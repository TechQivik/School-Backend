import Subscription from '../models/Subscription.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import School from '../models/School.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { syncExpired, retireOtherActive } from '../utils/subscriptions.js';
import { activeModuleKeys } from '../utils/moduleCatalog.js';

const STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CANCELLED'];
const SUSPENDED_MSG = 'This school is suspended. Set the school back to Active on the Schools page first.';
const validDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());

export const listSubscriptions = asyncHandler(async (req, res) => {
  await syncExpired();
  const filter = {};
  if (req.query.status && STATUSES.includes(req.query.status)) filter.status = req.query.status;
  if (req.query.schoolId) filter.schoolId = req.query.schoolId;
  const [items, counts] = await Promise.all([
    Subscription.find(filter).sort({ createdAt: -1 }).populate('schoolId', 'name code city').populate('planId', 'name code price billingCycle').lean(),
    Subscription.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const now = Date.now();
  for (const s of items) s.daysLeft = s.status === 'ACTIVE' ? Math.max(0, Math.ceil((new Date(s.endDate) - now) / 86400000)) : null;
  res.json({ success: true, data: { items, counts: Object.fromEntries(STATUSES.map((k) => [k, counts.find((c) => c._id === k)?.n || 0])) } });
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
  if (school.status === 'SUSPENDED') throw new HttpError(409, SUSPENDED_MSG);
  await syncExpired();
  const running = await Subscription.findOne({ schoolId, status: 'ACTIVE', endDate: { $gte: new Date() } }).populate('planId', 'name').lean();
  if (running) throw new HttpError(409, `${school.name} already has an active ${running.planId?.name || ''} plan (valid till ${new Date(running.endDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}). Cancel it first to assign a new plan.`.replace('  ', ' '));
  const start = new Date(startDate);
  const end = endDate ? new Date(endDate) : new Date(start);
  if (!endDate) {
    if (plan.billingCycle === 'MONTHLY') end.setMonth(end.getMonth() + 1);
    else end.setFullYear(end.getFullYear() + 1);
  }
  if (!validDate(start) || !validDate(end) || end <= start) throw new HttpError(400, 'Subscription dates are invalid.');
  const activeModules = new Set(await activeModuleKeys());
  const subscription = await Subscription.create({
    schoolId, planId, status: 'ACTIVE', startDate: start, endDate: end,
    amount: plan.price, modules: plan.modules.filter((key) => activeModules.has(key)), maxStudents: plan.maxStudents, maxBranches: plan.maxBranches, createdBy: req.user._id,
  });
  // Renewing / changing plan replaces the old one, so a later "Cancel" really switches the school off.
  const retired = await retireOtherActive(schoolId, subscription._id, 'RENEWED');
  res.status(201).json({ success: true, message: retired ? `Subscription assigned. ${retired} earlier active subscription(s) were replaced.` : 'Subscription assigned.', data: { subscription } });
});

export const updateSubscription = asyncHandler(async (req, res) => {
  const sub = await Subscription.findById(req.params.id);
  if (!sub) throw new HttpError(404, 'Subscription not found.');
  const { status, startDate, endDate, amount, planId, modules, maxStudents, maxBranches, cancelReason } = req.body || {};
  const wasActive = sub.status === 'ACTIVE';
  if (status !== undefined) {
    if (!STATUSES.includes(status)) throw new HttpError(400, 'Invalid status.');
    if (status === 'ACTIVE' && sub.status !== 'ACTIVE' && (await School.findById(sub.schoolId).select('status').lean())?.status === 'SUSPENDED') throw new HttpError(409, SUSPENDED_MSG);
    sub.status = status;
    if (status !== 'SUSPENDED') sub.suspendedAt = undefined;
    else if (!sub.suspendedAt) sub.suspendedAt = new Date();
    if (status === 'CANCELLED' && !sub.cancelledAt) { sub.cancelledAt = new Date(); sub.endedReason = 'CANCELLED'; if (cancelReason !== undefined) sub.cancelReason = String(cancelReason).slice(0, 300); }
    if (status !== 'CANCELLED') { sub.cancelledAt = undefined; sub.cancelReason = ''; sub.endedReason = status === 'EXPIRED' ? 'EXPIRED' : undefined; }
  }
  if (startDate) sub.startDate = new Date(startDate);
  if (endDate) sub.endDate = new Date(endDate);
  if (!validDate(sub.startDate) || !validDate(sub.endDate) || sub.endDate <= sub.startDate) throw new HttpError(400, 'Subscription dates are invalid.');
  if (sub.status === 'ACTIVE' && sub.endDate < new Date()) throw new HttpError(400, 'End date is in the past. Extend the end date to make this subscription active.');
  if (amount !== undefined) { if (!(Number(amount) >= 0)) throw new HttpError(400, 'Invalid amount.'); sub.amount = Number(amount); }
  if (planId && String(planId) !== String(sub.planId)) {
    const plan = await SubscriptionPlan.findById(planId);
    if (!plan) throw new HttpError(404, 'Plan not found.');
    const activeModules = new Set(await activeModuleKeys());
    Object.assign(sub, { planId: plan._id, modules: plan.modules.filter((key) => activeModules.has(key)), maxStudents: plan.maxStudents, maxBranches: plan.maxBranches });
    if (amount === undefined) sub.amount = plan.price;
  }
  if (modules !== undefined) {
    if (!Array.isArray(modules)) throw new HttpError(400, 'modules must be an array.');
    const active = new Set(await activeModuleKeys());
    const allowed = new Set([...active, ...sub.modules]);
    const nextModules = [...new Set(modules)];
    if (nextModules.some((key) => typeof key !== 'string' || !allowed.has(key))) throw new HttpError(400, 'Modules must contain only active module keys.');
    sub.modules = nextModules;
  }
  if (maxStudents !== undefined) sub.maxStudents = Math.max(1, Number(maxStudents) || 1);
  if (maxBranches !== undefined) sub.maxBranches = Math.max(1, Number(maxBranches) || 1);
  await sub.save();
  let retired = 0;
  if (sub.status === 'ACTIVE' && !wasActive) retired = await retireOtherActive(sub.schoolId, sub._id, 'RENEWED'); // reactivated => the only live one
  if (sub.status === 'CANCELLED' && wasActive) retired = await cancelRest(sub, sub.cancelReason);
  res.json({ success: true, data: { subscription: sub, otherAffected: retired } });
});

// Cancels every other live subscription of the same school, so the school is really switched off.
async function cancelRest(sub, reason = '') {
  const res = await Subscription.updateMany(
    { schoolId: sub.schoolId, status: 'ACTIVE', _id: { $ne: sub._id } },
    { $set: { status: 'CANCELLED', cancelledAt: new Date(), endedReason: 'CANCELLED', cancelReason: reason } },
  );
  return res.modifiedCount || 0;
}

// POST /subscriptions/:id/cancel  { reason? }
export const cancelSubscription = asyncHandler(async (req, res) => {
  const sub = await Subscription.findById(req.params.id);
  if (!sub) throw new HttpError(404, 'Subscription not found.');
  if (sub.status === 'CANCELLED') throw new HttpError(409, 'This subscription is already cancelled.');
  if (sub.status === 'EXPIRED') throw new HttpError(409, 'This subscription has already expired.');
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  Object.assign(sub, { status: 'CANCELLED', cancelledAt: new Date(), endedReason: 'CANCELLED', cancelReason: reason });
  await sub.save();
  const others = await cancelRest(sub, reason);
  res.json({ success: true, message: others ? `Subscription cancelled (${others} other active subscription(s) of this school were cancelled too).` : 'Subscription cancelled. The school can no longer use the platform until you assign a new plan.', data: { subscription: sub } });
});

// POST /subscriptions/:id/reactivate  — puts a cancelled / expired subscription back to ACTIVE if its end date is still in the future.
export const reactivateSubscription = asyncHandler(async (req, res) => {
  const sub = await Subscription.findById(req.params.id);
  if (!sub) throw new HttpError(404, 'Subscription not found.');
  if (sub.status === 'ACTIVE') throw new HttpError(409, 'This subscription is already active.');
  if (sub.status === 'EXPIRED' && sub.endedReason === 'RENEWED') throw new HttpError(409, 'This subscription was replaced by a newer plan. Assign or edit a subscription instead.');
  if (sub.endDate < new Date()) throw new HttpError(400, 'This subscription has passed its end date. Edit it with a new end date, or assign / renew a plan.');
  if ((await School.findById(sub.schoolId).select('status').lean())?.status === 'SUSPENDED') throw new HttpError(409, SUSPENDED_MSG);
  Object.assign(sub, { status: 'ACTIVE', cancelledAt: undefined, cancelReason: '', endedReason: undefined, suspendedAt: undefined });
  await sub.save();
  await retireOtherActive(sub.schoolId, sub._id, 'RENEWED');
  res.json({ success: true, message: 'Subscription reactivated.', data: { subscription: sub } });
});

export const deleteSubscription = asyncHandler(async (req, res) => {
  const sub = await Subscription.findById(req.params.id);
  if (!sub) throw new HttpError(404, 'Subscription not found.');
  const wasActive = sub.status === 'ACTIVE';
  await sub.deleteOne();
  // Deleting a live renewal is an "undo": bring back the subscription it replaced, if that one is still within its dates.
  let restored = null;
  if (wasActive) {
    restored = await Subscription.findOneAndUpdate(
      { schoolId: sub.schoolId, status: 'EXPIRED', endedReason: 'RENEWED', endDate: { $gte: new Date() } },
      { $set: { status: 'ACTIVE' }, $unset: { endedReason: 1 } }, { sort: { endDate: -1 }, new: true });
  }
  res.json({ success: true, message: restored ? 'Subscription deleted. The previous subscription is active again.' : 'Subscription deleted.' });
});
