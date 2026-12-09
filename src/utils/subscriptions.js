import Subscription from '../models/Subscription.js';

// Subscriptions never expire "by themselves" in MongoDB, so we flip them lazily whenever they are read.
// (Access control in loadTenant already checks endDate, this keeps the status column and reports truthful.)
export async function syncExpired() {
  await Subscription.updateMany(
    { status: 'ACTIVE', endDate: { $lt: new Date() } },
    { $set: { status: 'EXPIRED', endedReason: 'EXPIRED' } },
  );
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
