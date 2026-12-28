import mongoose from 'mongoose';
import User from '../models/User.js';
import { ClassRoom, Parent, Student, Teacher } from '../models/academic.models.js';
import Branch from '../models/Branch.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { loadFamily } from '../utils/family.js';

const isId = (v) => mongoose.isValidObjectId(v);

/** Keeps only ids of students that really belong to this school. */
async function schoolStudents(schoolId, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter(isId);
  if (!list.length) return [];
  return Student.find({ schoolId, _id: { $in: list } }).select('_id name').lean();
}

async function schoolClasses(schoolId, branchId, ids) {
  if (!Array.isArray(ids)) throw new HttpError(400, 'classIds must be an array.');
  const list = [...new Set(ids.map(String))];
  if (list.some((id) => !isId(id))) throw new HttpError(400, 'One or more selected classes are invalid.');
  if (!list.length) return [];
  const classes = await ClassRoom.find({ schoolId, branchId, _id: { $in: list } }).select('_id').lean();
  if (classes.length !== list.length) throw new HttpError(400, 'Select classes from the chosen branch.');
  return classes.map((cls) => cls._id);
}

async function officeStaffProfile(schoolId, email, userId) {
  const alternatives = [];
  if (userId) alternatives.push({ userId });
  if (email) {
    const escaped = String(email).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    alternatives.push({ email: { $regex: `^${escaped}$`, $options: 'i' } });
  }
  return alternatives.length ? Teacher.findOne({ schoolId, $or: alternatives }).select('staffCategory').lean() : null;
}
async function linkTeacherProfile(schoolId, user, teacherId) {
  await Teacher.updateMany({ schoolId, userId: user._id }, { $unset: { userId: 1 } });

  let profile = null;
  if (teacherId) {
    if (!isId(teacherId)) throw new HttpError(400, 'Invalid Staff profile.');
    profile = await Teacher.findOne({ schoolId, _id: teacherId });
    if (!profile) throw new HttpError(404, 'Selected Staff profile was not found.');
    if (profile.userId && String(profile.userId) !== String(user._id)) throw new HttpError(409, 'This Staff profile is already linked to another login.');
  } else {
    const escapedEmail = String(user.email).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    profile = await Teacher.findOne({ schoolId, email: { $regex: `^${escapedEmail}$`, $options: 'i' }, $or: [{ userId: null }, { userId: { $exists: false } }] });
  }

  if (profile) {
    profile.userId = user._id;
    await profile.save();
  }
}
/** The Parent record behind a PARENT login; links an existing record with the same email, or creates one. */
async function parentFor(user, { phone } = {}) {
  const schoolId = user.schoolId;
  let parent = await Parent.findOne({ schoolId, userId: user._id });
  if (parent) return parent;
  parent = await Parent.findOne({ schoolId, email: user.email, $or: [{ userId: null }, { userId: { $exists: false } }] });
  if (parent) {
    parent.userId = user._id;
    await parent.save();
    return parent;
  }
  return Parent.create({ schoolId, branchId: user.branchId, name: user.name, email: user.email, phone: phone || 'Not provided', userId: user._id });
}

/** Replaces the children linked to a parent or student login. */
async function linkChildren(user, studentIds, opts = {}) {
  const schoolId = user.schoolId;
  const students = await schoolStudents(schoolId, studentIds);
  if (user.role === 'PARENT') {
    const parent = await parentFor(user, opts);
    const keep = students.map((st) => st._id);
    await Student.updateMany({ schoolId, parentIds: parent._id, _id: { $nin: keep } }, { $pull: { parentIds: parent._id } });
    if (keep.length) await Student.updateMany({ schoolId, _id: { $in: keep } }, { $addToSet: { parentIds: parent._id } });
    parent.studentIds = keep;
    await parent.save();
  } else if (user.role === 'STUDENT') {
    if (students.length > 1) throw new HttpError(400, 'A student login can be linked to one student only.');
    await Student.updateMany({ schoolId, userId: user._id }, { $unset: { userId: 1 } });
    if (students.length) await Student.updateOne({ schoolId, _id: students[0]._id }, { $set: { userId: user._id } });
  } else {
    throw new HttpError(400, 'Only parent and student logins can be linked to students.');
  }
  return students;
}

/** Children linked to each PARENT / STUDENT login in the list (for the admin screen). */
async function childrenByUser(schoolId, users) {
  const out = new Map();
  const parentUsers = users.filter((u) => u.role === 'PARENT').map((u) => u._id);
  const studentUsers = users.filter((u) => u.role === 'STUDENT').map((u) => u._id);
  if (parentUsers.length) {
    const parents = await Parent.find({ schoolId, userId: { $in: parentUsers } }).select('_id userId').lean();
    const kids = parents.length ? await Student.find({ schoolId, parentIds: { $in: parents.map((p) => p._id) } }).select('_id name parentIds').lean() : [];
    for (const p of parents) out.set(String(p.userId), kids.filter((k) => k.parentIds.some((id) => String(id) === String(p._id))).map(({ _id, name }) => ({ _id, name })));
  }
  if (studentUsers.length) {
    const kids = await Student.find({ schoolId, userId: { $in: studentUsers } }).select('_id name userId').lean();
    for (const k of kids) out.set(String(k.userId), [{ _id: k._id, name: k.name }]);
  }
  return out;
}

// School Admin creates staff/parent/student logins inside their own school only.
// For PARENT, `studentIds` links the login to their children; for STUDENT, `studentIds` holds the one student record.
export const createSchoolUser = asyncHandler(async (req, res) => {
  const { name, email, password, role, branchId, phone, studentIds, teacherId } = req.body || {};
  // DRIVER: bus driver login for live tracking (mobile app only; sees only his route)
  // TRANSPORT_MANAGER (website + app, Transport and Logistics only) and ATTENDANT (bus attendant, app only) need the Transport Logistics module
  if (!['TEACHER', 'PARENT', 'STUDENT', 'DRIVER', 'TRANSPORT_MANAGER', 'ATTENDANT'].includes(role)) throw new HttpError(400, 'role must be TEACHER, PARENT, STUDENT, DRIVER, TRANSPORT_MANAGER or ATTENDANT.');
  if (['TRANSPORT_MANAGER', 'ATTENDANT'].includes(role) && !req.tenant?.modules?.has('LOGISTICS')) throw new HttpError(403, 'Transport Manager and Bus attendant logins need the Transport Logistics module. Ask the platform admin to enable it.');
  if (!name || !email || !password || String(password).length < 10) throw new HttpError(400, 'name, email and a 10+ char password are required.');
  if (role === 'STUDENT' && Array.isArray(studentIds) && studentIds.length > 1) throw new HttpError(400, 'A student login can be linked to one student only.');
  const selectedBranchId = branchId || req.user.branchId;
  const classIds = role === 'TEACHER' ? await schoolClasses(req.user.schoolId, selectedBranchId, req.body?.classIds || []) : [];
  if (classIds.length && (await officeStaffProfile(req.user.schoolId, email, null))?.staffCategory === 'OFFICE_STAFF') throw new HttpError(400, 'Office Staff accounts cannot be assigned to teaching classes.');
  const u = await User.create({ name, email, password, role, schoolId: req.user.schoolId, branchId: selectedBranchId, classIds });
  let children = [];
  try {
    if (role === 'PARENT' || (role === 'STUDENT' && studentIds?.length)) children = await linkChildren(u, studentIds, { phone });
  } catch (err) {
    await User.deleteOne({ _id: u._id }); // don't leave a half-created login behind
    throw err;
  }
  if (role === 'TEACHER') await linkTeacherProfile(u.schoolId, u, teacherId).catch(async (err) => { await User.deleteOne({ _id: u._id }); throw err; });
  res.status(201).json({ success: true, data: { user: { id: u._id, name: u.name, email: u.email, role: u.role }, children } });
});

export const listSchoolUsers = asyncHandler(async (req, res) => {
  const filter = { schoolId: req.user.schoolId, ...(req.query.role ? { role: req.query.role } : {}) };
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const [items, total] = await Promise.all([
    User.find(filter).select('name email role branchId classIds isActive lastLoginAt').populate('classIds', 'name section').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  const kids = await childrenByUser(req.user.schoolId, items);
  res.json({ success: true, data: {
    items: items.map((u) => (u.role === 'PARENT' || u.role === 'STUDENT' ? { ...u, children: kids.get(String(u._id)) || [] } : u)),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  } });
});

export const setUserActive = asyncHandler(async (req, res) => {
  const u = await User.findOneAndUpdate({ _id: req.params.id, schoolId: req.user.schoolId, role: { $nin: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] } }, { isActive: !!req.body.isActive }, { new: true }).select('name email role isActive');
  if (!u) throw new HttpError(404, 'User not found.');
  res.json({ success: true, data: { user: u } });
});

// PUT /school/users/:id/children { studentIds: [...] } — School Admin links a parent/student login to students.
export const setUserChildren = asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'User not found.');
  const user = await User.findOne({ _id: req.params.id, schoolId: req.user.schoolId, role: { $in: ['PARENT', 'STUDENT'] } });
  if (!user) throw new HttpError(404, 'Parent or student login not found.');
  const children = await linkChildren(user, req.body?.studentIds);
  res.json({ success: true, data: { children } });
});

// GET /school/my-children — the signed-in parent's children (or the student themself), with class names.
export const myChildren = asyncHandler(async (req, res) => {
  const family = await loadFamily(req);
  const classes = family.classIds.length ? await ClassRoom.find({ _id: { $in: family.classIds } }).select('name section').lean() : [];
  const byId = new Map(classes.map((c) => [String(c._id), c]));
  const items = family.students.map((st) => {
    const c = byId.get(String(st.classId));
    return { _id: st._id, name: st.name, admissionNo: st.admissionNo, rollNo: st.rollNo, classId: st.classId, className: c ? `${c.name}${c.section ? ' - ' + c.section : ''}` : '' };
  });
  res.json({ success: true, data: { items } });
});

// Edit a teacher / parent / student login (School Admin). Password reset = send newPassword.
export const updateSchoolUser = asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'User not found.');
  const u = await User.findOne({ _id: req.params.id, schoolId: req.user.schoolId, role: { $nin: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] } }).select('+password');
  if (!u) throw new HttpError(404, 'User not found.');
  const { name, email, isActive, branchId, newPassword, classIds, teacherId } = req.body || {};
  if (name !== undefined) { if (!String(name).trim()) throw new HttpError(400, 'Name cannot be empty.'); u.name = String(name).trim(); }
  if (email !== undefined && String(email).toLowerCase().trim() !== u.email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Invalid email.');
    if (await User.exists({ email: String(email).toLowerCase().trim(), _id: { $ne: u._id } })) throw new HttpError(409, 'This email is already registered.');
    u.email = email;
  }
  if (isActive !== undefined) u.isActive = !!isActive;
  if (branchId) { if (!isId(branchId) || !(await Branch.exists({ _id: branchId, schoolId: req.user.schoolId }))) throw new HttpError(400, 'Branch not found in your school.'); u.branchId = branchId; }
  if (classIds !== undefined) {
    if (u.role !== 'TEACHER') throw new HttpError(400, 'Classes can only be assigned to teacher logins.');
    const selected = await schoolClasses(req.user.schoolId, u.branchId, classIds);
    if (selected.length && (await officeStaffProfile(req.user.schoolId, u.email, u._id))?.staffCategory === 'OFFICE_STAFF') throw new HttpError(400, 'Office Staff accounts cannot be assigned to teaching classes.');
    u.classIds = selected;
  }
  if (newPassword) { if (String(newPassword).length < 10) throw new HttpError(400, 'Password must be at least 10 characters.'); u.password = newPassword; }
  await u.save();
  if (u.role === 'TEACHER') await linkTeacherProfile(u.schoolId, u, teacherId);
  res.json({ success: true, data: { user: { _id: u._id, id: u._id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, branchId: u.branchId, classIds: u.classIds } } });
});

// Delete a login. Parent/student records stay, but are unlinked from the removed login.
export const deleteSchoolUser = asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'User not found.');
  const u = await User.findOneAndDelete({ _id: req.params.id, schoolId: req.user.schoolId, role: { $nin: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] } });
  if (!u) throw new HttpError(404, 'User not found.');
  await Promise.all([
    Parent.updateMany({ schoolId: u.schoolId, userId: u._id }, { $unset: { userId: 1 } }),
    Student.updateMany({ schoolId: u.schoolId, userId: u._id }, { $unset: { userId: 1 } }),
    Teacher.updateMany({ schoolId: u.schoolId, userId: u._id }, { $unset: { userId: 1 } }),
  ]);
  res.json({ success: true, message: 'User deleted.' });
});
