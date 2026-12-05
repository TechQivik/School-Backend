import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { setSessionCookie, clearSessionCookie } from '../utils/cookies.js';

function issueToken(user) {
  return jwt.sign({ sub: user._id.toString(), role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
  });
}
function publicUser(user) {
  return { id: user._id, name: user.name, email: user.email, role: user.role, schoolId: user.schoolId, branchId: user.branchId };
}
async function loginByRole(req, res, role) {
  const roles = Array.isArray(role) ? role : [role];
  const { email, password } = req.body || {};
  if (!email || !password) throw new HttpError(400, 'Email and password are required.');
  const user = await User.findOne({ email: String(email).toLowerCase().trim(), role: { $in: roles } }).select('+password');
  if (!user || !(await user.comparePassword(password))) throw new HttpError(401, 'Invalid email or password.');
  if (!user.isActive) throw new HttpError(403, 'This account has been deactivated.');
  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });
  setSessionCookie(res, issueToken(user));
  res.json({ success: true, data: { user: publicUser(user) } });
}
export const superAdminLogin = asyncHandler((req, res) => loginByRole(req, res, 'SUPER_ADMIN'));
export const schoolAdminLogin = asyncHandler((req, res) => loginByRole(req, res, ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']));
export const me = asyncHandler(async (req, res) => res.json({ success: true, data: { user: publicUser(req.user) } }));
export const logout = asyncHandler(async (_req, res) => {
  clearSessionCookie(res);
  res.json({ success: true, message: 'Signed out successfully.' });
});
