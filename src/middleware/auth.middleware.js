import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const authenticate = asyncHandler(async (req, _res, next) => {
  const cookieName = process.env.COOKIE_NAME || 'schoolflow_session';
  const header = req.get('authorization') || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  const token = bearer || req.cookies?.[cookieName];
  if (!token) throw new HttpError(401, 'Please sign in to continue.');
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    throw new HttpError(401, 'Your session is invalid or has expired. Please sign in again.');
  }
  const user = await User.findById(payload.sub).select('name email role schoolId branchId isActive');
  if (!user || !user.isActive) throw new HttpError(401, 'This account is unavailable.');
  req.user = {
    ...user.toObject(),
    id: user.id,
    permissionRole: ['PRINCIPAL', 'CORRESPONDENT'].includes(user.role) ? 'SCHOOL_ADMIN' : user.role,
  };
  next();
});

export function authorize(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.some((role) => role === req.user.role || role === req.user.permissionRole)) {
      return next(new HttpError(403, 'You do not have permission to perform this action.'));
    }
    next();
  };
}

export function requireSchool(req, _res, next) {
  if (!req.user?.schoolId) return next(new HttpError(403, 'A school account is required.'));
  next();
}
