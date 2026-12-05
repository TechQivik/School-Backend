import User from '../models/User.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
// School Admin creates staff/parent/student logins inside their own school only.
export const createSchoolUser = asyncHandler(async (req, res) => {
  const { name, email, password, role, branchId } = req.body || {};
  if (!['TEACHER', 'PARENT', 'STUDENT'].includes(role)) throw new HttpError(400, 'role must be TEACHER, PARENT or STUDENT.');
  if (!name || !email || !password || String(password).length < 10) throw new HttpError(400, 'name, email and a 10+ char password are required.');
  const u = await User.create({ name, email, password, role, schoolId: req.user.schoolId, branchId: branchId || req.user.branchId });
  res.status(201).json({ success: true, data: { user: { id: u._id, name: u.name, email: u.email, role: u.role } } });
});
export const listSchoolUsers = asyncHandler(async (req, res) => {
  const items = await User.find({ schoolId: req.user.schoolId, ...(req.query.role ? { role: req.query.role } : {}) }).select('name email role branchId isActive').lean();
  res.json({ success: true, data: { items } });
});
export const setUserActive = asyncHandler(async (req, res) => {
  const u = await User.findOneAndUpdate({ _id: req.params.id, schoolId: req.user.schoolId, role: { $ne: 'SCHOOL_ADMIN' } }, { isActive: !!req.body.isActive }, { new: true }).select('name email role isActive');
  if (!u) throw new HttpError(404, 'User not found.');
  res.json({ success: true, data: { user: u } });
});
