import Subscription from '../models/Subscription.js';

// Subscriptions never expire "by themselves" in MongoDB, so we flip them lazily whenever they are read.
// (Access control in loadTenant already checks endDate, this keeps the status column and reports truthful.)
export async function syncExpired() {
  await Subscription.updateMany(
    { status: { $in: ['ACTIVE', 'SUSPENDED'] }, endDate: { $lt: new Date() } },
    { $set: { status: 'EXPIRED', endedReason: 'EXPIRED' }, $unset: { suspendedAt: 1 } },
  );
}

// School status -> subscription status. Suspending a school suspends its live plan; making it Active again restores it.
export async function syncSchoolSubscriptions(schoolId, schoolStatus) {
  const now = new Date();
  if (schoolStatus === 'SUSPENDED') {
    const r = await Subscription.updateMany({ schoolId, status: 'ACTIVE' }, { $set: { status: 'SUSPENDED', suspendedAt: now } });
    return { suspended: r.modifiedCount || 0, restored: 0 };
  }
  if (schoolStatus === 'ACTIVE') {
    await Subscription.updateMany({ schoolId, status: 'SUSPENDED', endDate: { $lt: now } }, { $set: { status: 'EXPIRED', endedReason: 'EXPIRED' }, $unset: { suspendedAt: 1 } });
    const r = await Subscription.updateMany({ schoolId, status: 'SUSPENDED', endDate: { $gte: now } }, { $set: { status: 'ACTIVE' }, $unset: { suspendedAt: 1, endedReason: 1 } });
    return { suspended: 0, restored: r.modifiedCount || 0 };
  }
  return { suspended: 0, restored: 0 };
}

// A school must only ever have ONE live subscription. Anything else that is still ACTIVE is retired.
export async function retireOtherActive(schoolId, keepId, reason = 'RENEWED') {
  const res = await Subscription.updateMany(
    { schoolId, status: 'ACTIVE', _id: { $ne: keepId } },
    { $set: { status: 'EXPIRED', endedReason: reason } },
  );
  return res.modifiedCount || 0;
}

// Monthly value of a subscription: amount spread over its length in months.
export const monthlyValue = (s) => s.amount / Math.max(1, Math.round((new Date(s.endDate) - new Date(s.startDate)) / (30.44 * 86400000)));
