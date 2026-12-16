import Subscription from '../models/Subscription.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { activeModuleKeys } from '../utils/moduleCatalog.js';

async function validateModules(modules, allowedExisting = []) {
  if (!Array.isArray(modules)) throw new HttpError(400, 'Modules must be an array.');
  const available = new Set([...(await activeModuleKeys()), ...allowedExisting]);
  const normalized = [...new Set(modules)];
  if (normalized.some((key) => typeof key !== 'string' || !available.has(key))) {
    throw new HttpError(400, 'Modules must contain only active module keys.');
  }
  return normalized;
}

export const listPlans = asyncHandler(async (_req, res) => {
  const [plans, counts] = await Promise.all([
    SubscriptionPlan.find().sort({ price: 1 }).lean(),
    Subscription.aggregate([{ $match: { status: { $in: ['ACTIVE', 'PENDING'] } } }, { $group: { _id: '$planId', n: { $sum: 1 } } }]),
  ]);
  const n = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
  res.json({ success: true, data: { items: plans.map((p) => ({ ...p, schoolCount: n[String(p._id)] || 0 })) } });
});
export const createPlan = asyncHandler(async (req, res) => {
  const { name, code, price, billingCycle = 'YEARLY', description = '', maxStudents = 500, maxBranches = 1, modules = [] } = req.body || {};
  if (!name || !code || price === undefined) throw new HttpError(400, 'Plan name, code and price are required.');
  const planModules = await validateModules(modules);
  const plan = await SubscriptionPlan.create({ name, code, price, billingCycle, description, maxStudents, maxBranches, modules: planModules });
  res.status(201).json({ success: true, data: { plan } });
});
export const updatePlan = asyncHandler(async (req, res) => {
  const allowed = ['name','description','price','billingCycle','maxStudents','maxBranches','modules','isActive'];
  const update = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => allowed.includes(key)));
  if (!Object.keys(update).length) throw new HttpError(400, 'No valid plan fields supplied.');
  const current = await SubscriptionPlan.findById(req.params.id);
  if (!current) throw new HttpError(404, 'Plan not found.');
  if (update.modules !== undefined) update.modules = await validateModules(update.modules, current.modules);
  Object.assign(current, update);
  const plan = await current.save();
  if (!plan) throw new HttpError(404, 'Plan not found.');
  // Schools keep a copy of the plan's modules/limits made when they subscribed. With applyToSchools the copy is refreshed,
  // so the school's menus and the User roles screens follow the plan. (This replaces per-school "Module access" changes.)
  let updated = 0;
  if (req.body?.applyToSchools === true) {
    const set = {};
    for (const k of ['modules', 'maxStudents', 'maxBranches']) if (update[k] !== undefined) set[k] = plan[k];
    if (Object.keys(set).length) updated = (await Subscription.updateMany({ planId: plan._id, status: { $in: ['ACTIVE', 'PENDING'] } }, { $set: set })).modifiedCount || 0;
  }
  res.json({ success: true, message: updated ? `Plan updated. ${updated} school subscription(s) now use the new modules and limits.` : 'Plan updated.', data: { plan, updatedSubscriptions: updated } });
});

export const deletePlan = asyncHandler(async (req, res) => {
  const inUse = await Subscription.countDocuments({ planId: req.params.id });
  if (inUse) throw new HttpError(409, `This plan is used by ${inUse} subscription(s). Deactivate it instead of deleting.`);
  const plan = await SubscriptionPlan.findByIdAndDelete(req.params.id);
  if (!plan) throw new HttpError(404, 'Plan not found.');
  res.json({ success: true, message: 'Plan deleted.' });
});
