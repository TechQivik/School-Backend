import School from '../models/School.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import Subscription from '../models/Subscription.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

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
  const { name, code, email = '', phone = '', address = '', city = '', state = '', country = 'India', adminName, adminEmail, adminPassword, planId, branchName, branchCode } = req.body || {};
  if (!name || !code || !adminName || !adminEmail || !adminPassword || !planId) {
    throw new HttpError(400, 'School name, code, admin details and subscription plan are required.');
  }
  if (String(adminPassword).length < 10) throw new HttpError(400, 'School admin password must contain at least 10 characters.');
  const plan = await SubscriptionPlan.findOne({ _id: planId, isActive: true });
  if (!plan) throw new HttpError(400, 'Select a valid active subscription plan.');
  const normalizedAdminEmail = String(adminEmail).toLowerCase().trim();
  if (await User.exists({ email: normalizedAdminEmail })) throw new HttpError(409, 'This admin email is already registered.');

  const school = await School.create({ name, code, email, phone, address, city, state, country, createdBy: req.user._id });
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
  const [branches, subscription] = await Promise.all([
    Branch.find({ schoolId: school._id }).lean(),
    Subscription.findOne({ schoolId: school._id }).sort({ createdAt: -1 }).populate('planId', 'name code price billingCycle modules').lean(),
  ]);
  res.json({ success: true, data: { school, branches, subscription } });
});

export const updateSchoolStatus = asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  if (!['ACTIVE', 'PENDING', 'SUSPENDED'].includes(status)) throw new HttpError(400, 'Invalid school status.');
  const school = await School.findByIdAndUpdate(req.params.id, { status }, { new: true, runValidators: true });
  if (!school) throw new HttpError(404, 'School not found.');
  res.json({ success: true, data: { school } });
});
