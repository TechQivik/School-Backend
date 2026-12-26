import mongoose from 'mongoose';
import School from '../models/School.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import Subscription from '../models/Subscription.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { syncSchoolSubscriptions } from '../utils/subscriptions.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const THEMES = ['BLUE', 'GREEN', 'VIOLET', 'ROSE', 'AMBER'];
const BRANDING_COLORS = ['buttonColor', 'textColor', 'backgroundColor', 'modalBackgroundColor', 'modalTextColor', 'modalButtonColor'];
function cleanBranding(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'School branding must be an object.');
  const branding = {};
  for (const key of BRANDING_COLORS) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value[key])) throw new HttpError(400, `Enter a valid hex colour for ${key}.`);
    branding[key] = value[key];
  }
  return branding;
}

export const listSchools = asyncHandler(async (req, res) => {
  const { search = '', status, page = 1, limit = 20 } = req.query;
  const filter = {};
  if (status) filter.status = status;
  if (search) filter.$or = [
    { name: { $regex: search, $options: 'i' } },
    { code: { $regex: search, $options: 'i' } },
    { city: { $regex: search, $options: 'i' } },
  ];
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const [items, total] = await Promise.all([
    School.find(filter).sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    School.countDocuments(filter),
  ]);
  res.json({ success: true, data: { items, pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } } });
});

export const createSchool = asyncHandler(async (req, res) => {
  const { name, code, email = '', phone = '', address = '', city = '', state = '', country = 'India', adminName, adminEmail, adminPassword, planId, branchName, branchCode, theme = 'BLUE', logoUrl = '' } = req.body || {};
  const branding = cleanBranding(req.body?.branding);
  if (!THEMES.includes(theme)) throw new HttpError(400, 'Choose a valid school UI template.');
  if (!name || !code || !adminName || !adminEmail || !adminPassword || !planId) {
    throw new HttpError(400, 'School name, code, admin details and subscription plan are required.');
  }
  if (String(adminPassword).length < 10) throw new HttpError(400, 'School admin password must contain at least 10 characters.');
  const plan = await SubscriptionPlan.findOne({ _id: planId, isActive: true });
  if (!plan) throw new HttpError(400, 'Select a valid active subscription plan.');
  const normalizedAdminEmail = String(adminEmail).toLowerCase().trim();
  if (await User.exists({ email: normalizedAdminEmail })) throw new HttpError(409, 'This admin email is already registered.');

  const school = await School.create({ name, code, email, phone, address, city, state, country, theme, logoUrl: typeof logoUrl === 'string' ? logoUrl.slice(0, 500000) : '', ...(branding ? { branding } : {}), status: 'ACTIVE', createdBy: req.user._id });
  try {
    const branch = await Branch.create({
      schoolId: school._id,
      name: branchName || `${name} - Main Branch`,
      code: branchCode || `${String(code).toUpperCase()}-MAIN`,
      city,
      isMain: true,
    });
    const admin = await User.create({
      name: adminName, email: normalizedAdminEmail, password: adminPassword,
      role: 'SCHOOL_ADMIN', schoolId: school._id, branchId: branch._id,
    });
    const startDate = new Date();
    const endDate = new Date(startDate);
    if (plan.billingCycle === 'MONTHLY') endDate.setMonth(endDate.getMonth() + 1);
    else endDate.setFullYear(endDate.getFullYear() + 1);
    const subscription = await Subscription.create({
      schoolId: school._id, planId: plan._id, status: 'ACTIVE', startDate, endDate,
      amount: plan.price, modules: plan.modules, maxStudents: plan.maxStudents, maxBranches: plan.maxBranches, createdBy: req.user._id,
    });
    return res.status(201).json({
      success: true, message: 'School, main branch, school admin and subscription created.',
      data: { school, branch, admin: { id: admin._id, name: admin.name, email: admin.email, role: admin.role }, subscription },
    });
  } catch (error) {
    // Compensate partial onboarding if a later document creation fails.
    await Promise.all([
      User.deleteMany({ schoolId: school._id }),
      Branch.deleteMany({ schoolId: school._id }),
      Subscription.deleteMany({ schoolId: school._id }),
      School.deleteOne({ _id: school._id }),
    ]);
    throw error;
  }
});

export const getSchool = asyncHandler(async (req, res) => {
  const school = await School.findById(req.params.id).lean();
  if (!school) throw new HttpError(404, 'School not found.');
  const [branches, subscription, admin] = await Promise.all([
    Branch.find({ schoolId: school._id }).lean(),
    Subscription.findOne({ schoolId: school._id }).sort({ createdAt: -1 }).populate('planId', 'name code price billingCycle modules').lean(),
    User.findOne({ schoolId: school._id, role: 'SCHOOL_ADMIN' }).sort({ createdAt: 1 }).select('_id name email').lean(),
  ]);
  res.json({ success: true, data: { school, branches, subscription, admin } });
});

export const updateSchoolStatus = asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  if (!['ACTIVE', 'PENDING', 'SUSPENDED'].includes(status)) throw new HttpError(400, 'Invalid school status.');
  const school = await School.findByIdAndUpdate(req.params.id, { status }, { returnDocument: 'after', runValidators: true });
  if (!school) throw new HttpError(404, 'School not found.');
  const sync = await syncSchoolSubscriptions(school._id, status);   // keep the subscription status in step with the school
  const message = status === 'SUSPENDED'
    ? `School suspended.${sync.suspended ? ' Its subscription is suspended too.' : ''}`
    : status === 'ACTIVE' ? `School is active.${sync.restored ? ' Its subscription is active again.' : ''}` : 'School status updated.';
  res.json({ success: true, message, data: { school, subscription: sync } });
});

export const updateSchool = asyncHandler(async (req, res) => {
  const allowed = ['name', 'email', 'phone', 'address', 'city', 'state', 'country', 'theme', 'logoUrl'];
  const update = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => allowed.includes(k)));
  if (update.theme !== undefined && !THEMES.includes(update.theme)) throw new HttpError(400, 'Choose a valid school UI template.');
  if (update.logoUrl !== undefined) {
    if (typeof update.logoUrl !== 'string') throw new HttpError(400, 'School logo must be an image.');
    update.logoUrl = update.logoUrl.slice(0, 500000);
  }
  const branding = cleanBranding(req.body?.branding);
  if (branding) update.branding = { ...branding };
  if (!Object.keys(update).length) throw new HttpError(400, 'No valid fields supplied.');
  if (update.name !== undefined && !String(update.name).trim()) throw new HttpError(400, 'School name is required.');
  const school = await School.findById(req.params.id);
  if (!school) throw new HttpError(404, 'School not found.');
  if (update.branding) update.branding = { ...(school.branding || {}), ...update.branding };
  Object.assign(school, update);
  await school.validate();
  const { adminName, adminEmail, adminPassword } = req.body || {};
  const hasAdminUpdate = adminName !== undefined || adminEmail !== undefined || adminPassword !== undefined;
  if (hasAdminUpdate) {
    const admin = await User.findOne({ schoolId: school._id, role: 'SCHOOL_ADMIN' }).sort({ createdAt: 1 });
    if (!admin) throw new HttpError(404, 'This school does not have a School Admin login to update.');
    if (adminName !== undefined) {
      if (!String(adminName).trim()) throw new HttpError(400, 'School Admin name cannot be empty.');
      admin.name = String(adminName).trim();
    }
    if (adminEmail !== undefined) {
      const email = String(adminEmail).toLowerCase().trim();
      if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid School Admin email.');
      if (await User.exists({ email, _id: { $ne: admin._id } })) throw new HttpError(409, 'This admin email is already registered.');
      admin.email = email;
    }
    if (adminPassword) {
      if (String(adminPassword).length < 10) throw new HttpError(400, 'School Admin password must contain at least 10 characters.');
      admin.password = adminPassword;
    }
    await admin.save();
  }
  await school.save();
  res.json({ success: true, data: { school } });
});

// Permanent: removes the school and EVERYTHING it owns (branches, users, subscriptions, students, fees...). Needs the school code typed back.
export const deleteSchool = asyncHandler(async (req, res) => {
  const school = await School.findById(req.params.id);
  if (!school) throw new HttpError(404, 'School not found.');
  if (String(req.body?.confirmCode || '').toUpperCase() !== school.code) throw new HttpError(400, 'Type the school code exactly to confirm deletion.');
  const removed = {};
  for (const name of mongoose.modelNames()) {
    if (name === 'School') continue;
    const Model = mongoose.model(name);
    if (!Model.schema.path('schoolId')) continue;
    removed[name] = (await Model.deleteMany({ schoolId: school._id })).deletedCount;
  }
  await school.deleteOne();
  res.json({ success: true, message: `School ${school.code} and all its data were deleted.`, data: { removed } });
});
