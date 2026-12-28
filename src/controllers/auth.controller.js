import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import School from '../models/School.js';
import Subscription from '../models/Subscription.js';
import { getPlatformSettings } from './settings.controller.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { setSessionCookie, clearSessionCookie } from '../utils/cookies.js';

function issueToken(user) {
  return jwt.sign({ sub: user._id.toString(), role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
  });
}
async function publicUser(user, access = {}) {
  const role = user.role;
  const base = {
    id: user._id,
    name: user.name,
    email: user.email,
    role,
    permissionRole: ['PRINCIPAL', 'CORRESPONDENT'].includes(role) ? 'SCHOOL_ADMIN' : role,
    schoolId: user.schoolId,
    branchId: user.branchId,
  };
  if (!user.schoolId) return base;
  const school = await School.findById(user.schoolId).select('name theme branding logoUrl').lean();
  return { ...base, ...(access.renewalOnly ? { subscriptionExpired: true } : {}), schoolName: school?.name || '', schoolTheme: school?.theme || 'BLUE', schoolBranding: school?.branding || {}, schoolLogoUrl: school?.logoUrl || '' };
}

// School-side accounts may only sign in while their school is ACTIVE and has a live subscription.
async function assertSchoolAccess(user) {
  if (user.role === 'SUPER_ADMIN') return;
  if (!user.schoolId) throw new HttpError(403, 'This account is not linked to a school.');
  const school = await School.findById(user.schoolId).select('status');
  if (!school) throw new HttpError(403, 'This school no longer exists.');
  if (school.status === 'SUSPENDED') throw new HttpError(403, 'This school has been suspended. Please contact the platform administrator.');
  if (school.status === 'PENDING') throw new HttpError(403, 'This school is pending approval. Please contact the platform administrator.');
  const live = await Subscription.exists({ schoolId: user.schoolId, status: 'ACTIVE', endDate: { $gte: new Date() } });
  // Plan over: the School Admin may still sign in, but only to renew it online (Billing); everyone else waits.
  if (!live && user.role === 'SCHOOL_ADMIN') return { renewalOnly: true };
  if (!live) throw new HttpError(403, 'This school has no active subscription. Please contact the platform administrator to renew.');
  return {};
}
async function loginByRole(req, res, role) {
  const roles = Array.isArray(role) ? role : [role];
  if (!roles.includes('SUPER_ADMIN')) { const ps = await getPlatformSettings(); if (ps.maintenanceMode) throw new HttpError(503, ps.maintenanceMessage || 'The platform is under maintenance.'); }
  const { email, password } = req.body || {};
  if (!email || !password) throw new HttpError(400, 'Email and password are required.');
  const user = await User.findOne({ email: String(email).toLowerCase().trim(), role: { $in: roles } }).select('+password');
  if (!user || !(await user.comparePassword(password))) throw new HttpError(401, 'Invalid email or password.');
  if (!user.isActive) throw new HttpError(403, 'This account has been deactivated.');
  const access = await assertSchoolAccess(user);
  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });
  const token = issueToken(user);
  setSessionCookie(res, token);
  // Mobile app (header X-Client: mobile) gets the token in the body and sends it back as
  // "Authorization: Bearer <token>". The web app keeps using the HttpOnly cookie only.
  const isMobile = req.get('x-client') === 'mobile';
  res.json({ success: true, data: { user: await publicUser(user, access), ...(isMobile ? { token } : {}) } });
}
export const superAdminLogin = asyncHandler((req, res) => loginByRole(req, res, 'SUPER_ADMIN'));
// The mobile app has one login screen for every school user, so there it also signs in the Principal and Correspondent
// (the website keeps its own /principal/login and /correspondent/login pages).
export const schoolAdminLogin = asyncHandler((req, res) => loginByRole(req, res, req.get('x-client') === 'mobile'
  ? ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT', 'TEACHER', 'PARENT', 'STUDENT', 'DRIVER', 'TRANSPORT_MANAGER', 'ATTENDANT']
  : ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT', 'TRANSPORT_MANAGER']));
export const principalLogin = asyncHandler((req, res) => loginByRole(req, res, 'PRINCIPAL'));
export const correspondentLogin = asyncHandler((req, res) => loginByRole(req, res, 'CORRESPONDENT'));
export const me = asyncHandler(async (req, res) => { const access = await assertSchoolAccess(req.user); res.json({ success: true, data: { user: await publicUser(req.user, access) } }); });
export const logout = asyncHandler(async (_req, res) => {
  clearSessionCookie(res);
  res.json({ success: true, message: 'Signed out successfully.' });
});
