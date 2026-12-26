import User from '../models/User.js';
import School from '../models/School.js';
import Branch from '../models/Branch.js';
import { Parent, Student } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const ROLES = ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT', 'TEACHER', 'PARENT', 'STUDENT'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const listAdminUsers = asyncHandler(async (req, res) => {
  const { role, schoolId, search = '', status, page = 1, limit = 20 } = req.query;
  const filter = {};
  if (ROLES.includes(role)) filter.role = role;
  if (schoolId) filter.schoolId = schoolId;
  if (status === 'active') filter.isActive = true;
  if (status === 'inactive') filter.isActive = false;
  if (search) { const rx = { $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }; filter.$or = [{ name: rx }, { email: rx }]; }
  const p = Math.max(1, +page || 1), l = Math.min(100, Math.max(1, +limit || 20));
  const [items, total, counts] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l).populate('schoolId', 'name code').populate('branchId', 'name').lean(),
    User.countDocuments(filter),
    User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]),
  ]);
  res.json({ success: true, data: { items, pagination: { page: p, limit: l, total, pages: Math.ceil(total / l) }, roleCounts: Object.fromEntries(counts.map((c) => [c._id, c.n])) } });
});

async function resolveSchoolScope(role, body) {
  if (role === 'SUPER_ADMIN') return { schoolId: null, branchId: null };
  if (!body.schoolId) throw new HttpError(400, 'Select a school for this user.');
  const school = await School.findById(body.schoolId);
  if (!school) throw new HttpError(404, 'School not found.');
  let branch = null;
  if (body.branchId) branch = await Branch.findOne({ _id: body.branchId, schoolId: school._id });
  else branch = await Branch.findOne({ schoolId: school._id, isMain: true }) || await Branch.findOne({ schoolId: school._id });
  if (!branch) throw new HttpError(400, 'Branch not found in this school.');
  return { schoolId: school._id, branchId: branch._id };
}

export const createAdminUser = asyncHandler(async (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!ROLES.includes(role)) throw new HttpError(400, 'Invalid role.');
  if (!name?.trim() || !EMAIL.test(email || '')) throw new HttpError(400, 'A name and a valid email are required.');
  if (String(password || '').length < 10) throw new HttpError(400, 'Password must be at least 10 characters.');
  if (await User.exists({ email: email.toLowerCase().trim() })) throw new HttpError(409, 'This email is already registered.');
  const scope = await resolveSchoolScope(role, req.body);
  const u = await User.create({ name: name.trim(), email, password, role, ...scope });
  res.status(201).json({ success: true, data: { user: { _id: u._id, name: u.name, email: u.email, role: u.role } } });
});

export const updateAdminUser = asyncHandler(async (req, res) => {
  const u = await User.findById(req.params.id).select('+password');
  if (!u) throw new HttpError(404, 'User not found.');
  const isSelf = String(u._id) === String(req.user._id);
  const { name, email, isActive, role, newPassword, schoolId, branchId } = req.body || {};
  if (name !== undefined) { if (!String(name).trim()) throw new HttpError(400, 'Name cannot be empty.'); u.name = String(name).trim(); }
  if (email !== undefined && email.toLowerCase().trim() !== u.email) {
    if (!EMAIL.test(email)) throw new HttpError(400, 'Invalid email.');
    if (await User.exists({ email: email.toLowerCase().trim(), _id: { $ne: u._id } })) throw new HttpError(409, 'This email is already registered.');
    u.email = email;
  }
  if (isActive !== undefined) { if (isSelf && !isActive) throw new HttpError(400, 'You cannot deactivate your own account.'); u.isActive = !!isActive; }
  if (role !== undefined && role !== u.role) {
    if (isSelf) throw new HttpError(400, 'You cannot change your own role.');
    if (!ROLES.includes(role)) throw new HttpError(400, 'Invalid role.');
    if (role === 'SUPER_ADMIN') { u.schoolId = null; u.branchId = null; }
    u.role = role;
  }
  if (u.role !== 'SUPER_ADMIN' && (schoolId !== undefined || branchId !== undefined || (role && role !== 'SUPER_ADMIN'))) {
    const scope = await resolveSchoolScope(u.role, {
      schoolId: schoolId || u.schoolId,
      branchId: branchId || u.branchId,
    });
    u.schoolId = scope.schoolId;
    u.branchId = scope.branchId;
  }
  if (newPassword !== undefined && newPassword !== '') { if (String(newPassword).length < 10) throw new HttpError(400, 'Password must be at least 10 characters.'); u.password = newPassword; }
  await u.save();
  res.json({ success: true, data: { user: { _id: u._id, name: u.name, email: u.email, role: u.role, isActive: u.isActive } } });
});

export const deleteAdminUser = asyncHandler(async (req, res) => {
  const u = await User.findById(req.params.id);
  if (!u) throw new HttpError(404, 'User not found.');
  if (String(u._id) === String(req.user._id)) throw new HttpError(400, 'You cannot delete your own account.');
  if (u.role === 'SUPER_ADMIN' && (await User.countDocuments({ role: 'SUPER_ADMIN' })) <= 1) throw new HttpError(400, 'The last Super Admin cannot be deleted.');
  await u.deleteOne();
  await Promise.all([Parent.updateMany({ userId: u._id }, { $unset: { userId: 1 } }), Student.updateMany({ userId: u._id }, { $unset: { userId: 1 } })]);
  res.json({ success: true, message: 'User deleted.' });
});
