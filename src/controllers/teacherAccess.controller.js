import mongoose from 'mongoose';
import User from '../models/User.js';
import School from '../models/School.js';
import Branch from '../models/Branch.js';
import Subscription from '../models/Subscription.js';
import UserPermission from '../models/UserPermission.js';
import { AcademicYear, Teacher } from '../models/academic.models.js';
import { expandModules, INHERIT_ACCESS } from '../config/modules.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ACTIONS, effectiveMatrix, registeredModules, clearPermissionCache } from '../utils/permissions.js';
import { normalizeText } from '../utils/normalize.js';

// Per-teacher access: School -> Academic year -> Teacher -> modules/actions.
// Used by the Super Admin (any school, :schoolId in the URL) and by a School Admin (own school only).
const isId = (v) => mongoose.isValidObjectId(v);

async function schoolOf(req) {
  const id = req.user.role === 'SUPER_ADMIN' ? req.params.schoolId : req.user.schoolId;
  if (!isId(id)) throw new HttpError(404, 'School not found.');
  const school = await School.findById(id).select('name code').lean();
  if (!school) throw new HttpError(404, 'School not found.');
  return school;
}
async function teacherOf(school, userId) {
  if (!isId(userId)) throw new HttpError(404, 'Teacher login not found.');
  const u = await User.findOne({ _id: userId, schoolId: school._id, role: 'TEACHER' }).select('name email isActive').lean();
  if (!u) throw new HttpError(404, 'Teacher login not found in this school.');
  return u;
}
async function yearOf(school, yearId) {
  if (!isId(yearId)) throw new HttpError(400, 'Choose an academic year.');
  const y = await AcademicYear.findOne({ _id: yearId, schoolId: school._id }).select('name isCurrent').lean();
  if (!y) throw new HttpError(404, 'Academic year not found in this school.');
  return y;
}
// Only modules in the school's running plan can be given out.
async function planModules(schoolId) {
  const sub = await Subscription.findOne({ schoolId, status: 'ACTIVE', endDate: { $gte: new Date() } }).select('modules').lean();
  const all = registeredModules();
  return sub ? all.filter((m) => expandModules(sub.modules).has(m)) : all;
}

export const context = asyncHandler(async (req, res) => {
  const school = await schoolOf(req);
  const [years, teachers, rows, modules] = await Promise.all([
    AcademicYear.find({ schoolId: school._id }).sort({ startDate: -1 }).select('name isCurrent').lean(),
    User.find({ schoolId: school._id, role: 'TEACHER' }).sort({ name: 1 }).select('name email isActive').lean(),
    UserPermission.aggregate([{ $match: { schoolId: school._id } }, { $group: { _id: { u: '$userId', y: '$academicYearId' } } }]),
    planModules(school._id),
  ]);
  res.json({ success: true, data: { school, years, teachers, modules, actions: ACTIONS, custom: rows.map((r) => ({ userId: r._id.u, academicYearId: r._id.y })) } });
});

export const read = asyncHandler(async (req, res) => {
  const school = await schoolOf(req); await teacherOf(school, req.params.userId); const year = await yearOf(school, req.query.academicYearId);
  const rows = await UserPermission.find({ userId: req.params.userId, academicYearId: year._id }).lean();
  const modules = await planModules(school._id);
  let matrix;
  if (rows.length) { const m = new Map(rows.map((r) => [r.moduleKey, r.actions])); matrix = Object.fromEntries(registeredModules().map((k) => [k, m.get(k) || m.get(INHERIT_ACCESS[k]) || []])); }
  else matrix = await effectiveMatrix('TEACHER', school._id);   // nothing personal yet: start from the role setting
  res.json({ success: true, data: { custom: rows.length > 0, matrix, modules, academicYear: year } });
});

export const save = asyncHandler(async (req, res) => {
  const school = await schoolOf(req); await teacherOf(school, req.params.userId); const year = await yearOf(school, req.body?.academicYearId);
  const perms = req.body?.permissions;
  if (!perms || typeof perms !== 'object') throw new HttpError(400, 'permissions object is required.');
  const known = new Set(registeredModules());
  for (const k of Object.keys(perms)) if (!known.has(k)) throw new HttpError(400, `Unknown module: ${k}`);
  const ops = [...known].map((moduleKey) => {
    const clean = [...new Set(Array.isArray(perms[moduleKey]) ? perms[moduleKey] : [])].filter((a) => ACTIONS.includes(a));
    if (clean.length && !clean.includes('view')) clean.push('view');   // create / edit / delete need view
    return { updateOne: { filter: { userId: req.params.userId, academicYearId: year._id, moduleKey }, update: { $set: { schoolId: school._id, actions: clean } }, upsert: true } };
  });
  await UserPermission.bulkWrite(ops);
  clearPermissionCache();
  const savedRows = await UserPermission.find({ userId: req.params.userId, academicYearId: year._id }).select('moduleKey actions').lean();
  const savedMatrix = Object.fromEntries(savedRows.map(({ moduleKey, actions }) => [moduleKey, actions]));
  res.json({
    success: true,
    message: `Access saved for ${year.name}.${year.isCurrent ? '' : ' It takes effect when this becomes the current academic year.'}`,
    data: { matrix: Object.fromEntries([...known].map((moduleKey) => [moduleKey, savedMatrix[moduleKey] || []])) },
  });
});

export const reset = asyncHandler(async (req, res) => {
  const school = await schoolOf(req); await teacherOf(school, req.params.userId); const year = await yearOf(school, req.query.academicYearId || req.body?.academicYearId);
  await UserPermission.deleteMany({ userId: req.params.userId, academicYearId: year._id });
  clearPermissionCache();
  res.json({ success: true, message: 'Personal access removed. This teacher follows the Teacher role setting again.' });
});

// Quick "add teacher login" from the same screen (name, email, password).
export const createLogin = asyncHandler(async (req, res) => {
  const school = await schoolOf(req);
  const { name, email, password } = req.body || {};
  if (!name || !email || !password || String(password).length < 10) throw new HttpError(400, 'Name, email and a password of at least 10 characters are required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email.');
  if (await User.exists({ email: String(email).toLowerCase().trim() })) throw new HttpError(409, 'This email is already registered.');
  const branch = await Branch.findOne({ schoolId: school._id }).sort({ createdAt: 1 }).select('_id').lean();
  const user = await User.create({ name: normalizeText('name', name), email, password, role: 'TEACHER', schoolId: school._id, branchId: branch?._id || null });
  await Teacher.updateOne({ schoolId: school._id, email: user.email, userId: { $in: [null, undefined] } }, { $set: { userId: user._id } }); // link an existing staff record with this email
  res.status(201).json({ success: true, message: 'Teacher login created.', data: { teacher: { _id: user._id, name: user.name, email: user.email, isActive: true } } });
});
