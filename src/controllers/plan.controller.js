import SubscriptionPlan from '../models/SubscriptionPlan.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
export const listPlans = asyncHandler(async (_req, res) => {
  const plans = await SubscriptionPlan.find().sort({ price: 1 }).lean();
  res.json({ success: true, data: { items: plans } });
});
export const createPlan = asyncHandler(async (req, res) => {
  const { name, code, price, billingCycle = 'YEARLY', description = '', maxStudents = 500, maxBranches = 1, modules = [] } = req.body || {};
  if (!name || !code || price === undefined) throw new HttpError(400, 'Plan name, code and price are required.');
  if (!Array.isArray(modules)) throw new HttpError(400, 'Modules must be an array.');
  const plan = await SubscriptionPlan.create({ name, code, price, billingCycle, description, maxStudents, maxBranches, modules });
  res.status(201).json({ success: true, data: { plan } });
});
export const updatePlan = asyncHandler(async (req, res) => {
  const allowed = ['name','description','price','billingCycle','maxStudents','maxBranches','modules','isActive'];
  const update = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => allowed.includes(key)));
  if (!Object.keys(update).length) throw new HttpError(400, 'No valid plan fields supplied.');
  const plan = await SubscriptionPlan.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
  if (!plan) throw new HttpError(404, 'Plan not found.');
  res.json({ success: true, data: { plan } });
});
