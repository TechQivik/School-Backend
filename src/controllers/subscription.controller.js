import Subscription from '../models/Subscription.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import School from '../models/School.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
export const listSubscriptions = asyncHandler(async (_req, res) => {
  const items = await Subscription.find().sort({ createdAt: -1 }).populate('schoolId', 'name code city').populate('planId', 'name code price billingCycle').lean();
  res.json({ success: true, data: { items } });
});
export const assignSubscription = asyncHandler(async (req, res) => {
  const { schoolId, planId, startDate = new Date(), endDate } = req.body || {};
  if (!schoolId || !planId) throw new HttpError(400, 'School and plan are required.');
  const [school, plan] = await Promise.all([
    School.findById(schoolId),
    SubscriptionPlan.findOne({ _id: planId, isActive: true }),
  ]);
  if (!school) throw new HttpError(404, 'School not found.');
  if (!plan) throw new HttpError(404, 'Active subscription plan not found.');
  const start = new Date(startDate);
  const end = endDate ? new Date(endDate) : new Date(start);
  if (!endDate) {
    if (plan.billingCycle === 'MONTHLY') end.setMonth(end.getMonth() + 1);
    else end.setFullYear(end.getFullYear() + 1);
  }
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new HttpError(400, 'Subscription dates are invalid.');
  const subscription = await Subscription.create({
    schoolId, planId, status: 'ACTIVE', startDate: start, endDate: end,
    amount: plan.price, modules: plan.modules, maxStudents: plan.maxStudents, maxBranches: plan.maxBranches, createdBy: req.user._id,
  });
  res.status(201).json({ success: true, data: { subscription } });
});
