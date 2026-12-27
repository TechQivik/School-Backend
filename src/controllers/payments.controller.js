// Online payments with Razorpay (see utils/razorpay.js for where the keys live).
//
// Fee invoices (parents → the school's own Razorpay account)
//   website: POST /school/fee-invoices/:id/pay-online → Razorpay Checkout → POST /school/fee-invoices/:id/pay-online/verify
//   app:     POST /school/fee-invoices/:id/pay-link → opens the Razorpay page in the phone's browser → back to /pay/return
//   both:    GET  /school/online-payments/:id → status (also asks Razorpay, so it works without a webhook)
// School plan (School Admin → platform account), works even after the plan has expired
//   GET /billing, POST /billing/order, POST /billing/verify, POST /billing/link, GET /billing/payments/:id
// Public: GET /pay/return (page after paying through a link), POST /pay/webhook/school/:schoolId, POST /pay/webhook/platform
import mongoose from 'mongoose';
import School from '../models/School.js';
import User from '../models/User.js';
import Subscription from '../models/Subscription.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import OnlinePayment from '../models/OnlinePayment.js';
import { FeeInvoice, Notification } from '../models/ops.models.js';
import { Student, Parent } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { loadFamily } from '../utils/family.js';
import { scheduleFeeDueNotifications } from '../utils/feeNotifications.js';
import { deliverDueNotifications } from '../utils/push.js';
import { retireOtherActive, syncExpired } from '../utils/subscriptions.js';
import { activeModuleKeys } from '../utils/moduleCatalog.js';
import {
  KEY_ID_PATTERN, checkoutSignatureOk, keyMode, linkSignatureOk, openSecret, paise, platformConfigured, platformKeys, rzp, schoolKeys, sealSecret, webhookSignatureOk,
} from '../utils/razorpay.js';

// Each field listed on its own: MongoDB 4.4+ refuses "onlinePayments" together with "onlinePayments.keySecretEnc" (path collision).
const SECRET_FIELDS = 'onlinePayments.enabled onlinePayments.keyId onlinePayments.updatedAt +onlinePayments.keySecretEnc +onlinePayments.webhookSecretEnc';
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const today = () => new Date(new Date().toISOString().slice(0, 10));
const receiptNo = () => `RCT-${Date.now().toString(36).toUpperCase()}`;
const ref = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.toUpperCase().slice(0, 40);
const publicBase = (req) => {
  const host = req.get('x-forwarded-host') || req.get('host');
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '');
  return `${local ? req.protocol : 'https'}://${host}`;
};
const balanceOf = (inv) => Math.round((Number(inv.amount) - Number(inv.discount || 0) - Number(inv.paid || 0)) * 100) / 100;
const out = (p) => ({ _id: p._id, kind: p.kind, status: p.status, amount: p.amount, title: p.title, receiptNo: p.receiptNo, paidAt: p.paidAt, method: p.method, paymentId: p.paymentId, mode: p.mode, validTill: p.validTill, createdAt: p.createdAt });

// =====================================================================================================
// School settings → Online payments (School Admin)
// =====================================================================================================
export const readPaymentSettings = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select(`${SECRET_FIELDS}`).lean();
  const p = school?.onlinePayments || {};
  res.json({ success: true, data: { settings: {
    enabled: !!p.enabled, keyId: p.keyId || '', mode: keyMode(p.keyId), hasKeySecret: !!p.keySecretEnc, hasWebhookSecret: !!p.webhookSecretEnc, updatedAt: p.updatedAt || null,
    webhookUrl: `${publicBase(req)}/api/v1/pay/webhook/school/${req.user.schoolId}`,
  } } });
});

export const savePaymentSettings = asyncHandler(async (req, res) => {
  const { enabled, keyId, keySecret, webhookSecret } = req.body || {};
  const school = await School.findById(req.user.schoolId).select(`${SECRET_FIELDS}`);
  if (!school) throw new HttpError(404, 'School not found.');
  const p = school.onlinePayments || {};
  const nextKeyId = keyId !== undefined ? String(keyId).trim() : p.keyId || '';
  if (nextKeyId && !KEY_ID_PATTERN.test(nextKeyId)) throw new HttpError(400, 'Key ID must look like rzp_test_… or rzp_live_… (Razorpay → Account & Settings → API keys).');
  const keyChanged = nextKeyId !== (p.keyId || '');
  const newSecret = keySecret !== undefined && String(keySecret).trim() ? String(keySecret).trim() : '';
  if (keyChanged && nextKeyId && !newSecret) throw new HttpError(400, 'Enter the Key secret for this Key ID.');
  if (newSecret && newSecret.length < 10) throw new HttpError(400, 'The Key secret looks too short.');
  const turnOn = enabled !== undefined ? !!enabled : !!p.enabled;
  if (turnOn && !nextKeyId) throw new HttpError(400, 'Enter the Razorpay Key ID and Key secret before turning on online payment.');
  if (turnOn && !newSecret && !p.keySecretEnc) throw new HttpError(400, 'Enter the Razorpay Key secret before turning on online payment.');
  // New keys: make sure Razorpay accepts them before saving.
  if (newSecret) await rzp({ keyId: nextKeyId, keySecret: newSecret }, 'GET', '/payments?count=1');
  school.onlinePayments = {
    enabled: turnOn, keyId: nextKeyId,
    keySecretEnc: newSecret ? sealSecret(newSecret) : (nextKeyId ? p.keySecretEnc : ''),
    webhookSecretEnc: webhookSecret !== undefined ? (String(webhookSecret).trim() ? sealSecret(String(webhookSecret).trim()) : '') : p.webhookSecretEnc || '',
    updatedAt: new Date(),
  };
  await school.save({ validateModifiedOnly: true });
  const s = school.onlinePayments;
  res.json({ success: true, message: turnOn ? `Online payment is on (${keyMode(s.keyId) === 'LIVE' ? 'live' : 'test'} mode).` : 'Online payment settings saved. Online payment is off.',
    data: { settings: { enabled: !!s.enabled, keyId: s.keyId, mode: keyMode(s.keyId), hasKeySecret: !!s.keySecretEnc, hasWebhookSecret: !!s.webhookSecretEnc, updatedAt: s.updatedAt,
      webhookUrl: `${publicBase(req)}/api/v1/pay/webhook/school/${req.user.schoolId}` } } });
});

/** Is online fee payment available for this school? (parents' screens show the "Pay online" button) */
export const paymentAvailability = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select(`${SECRET_FIELDS}`).lean();
  const keys = schoolKeys(school);
  res.json({ success: true, data: { enabled: !!keys, mode: keys ? keyMode(keys.keyId) : '' } });
});

// =====================================================================================================
// Fee invoices (parent / School Admin)
// =====================================================================================================
async function invoiceFor(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Invoice not found.');
  const inv = ['PARENT', 'STUDENT'].includes(req.user.role)
    ? await FeeInvoice.findOne({ _id: req.params.id, schoolId: req.user.schoolId })
    : await FeeInvoice.findOne({ _id: req.params.id, ...branchFilter(req) });
  if (!inv) throw new HttpError(404, 'Invoice not found.');
  if (['PARENT', 'STUDENT'].includes(req.user.role)) {
    const family = await loadFamily(req);
    if (!family?.students.some((s) => String(s._id) === String(inv.studentId))) throw new HttpError(404, 'Invoice not found.');
  }
  return inv;
}

async function prepareFee(req) {
  const inv = await invoiceFor(req);
  const school = await School.findById(req.user.schoolId).select(`name ${SECRET_FIELDS}`).lean();
  const keys = schoolKeys(school);
  if (!keys) throw new HttpError(409, 'Online payment is not set up for this school yet. Please pay at the school office or ask the school to turn it on.');
  const balance = balanceOf(inv);
  if (!(balance > 0)) throw new HttpError(409, 'This invoice is already fully paid.');
  const asked = req.body?.amount !== undefined && req.body?.amount !== '' ? Number(req.body.amount) : balance;
  if (!Number.isFinite(asked) || asked < 1) throw new HttpError(400, 'Enter an amount of at least ₹1.');
  if (asked > balance) throw new HttpError(400, `Amount cannot be more than the balance due (${money(balance)}).`);
  const amount = Math.round(asked * 100) / 100;
  const student = await Student.findById(inv.studentId).select('name admissionNo').lean();
  const title = `${inv.title || 'Fee invoice'} – ${student?.name || 'Student'}`.slice(0, 120);
  return { inv, school, keys, amount, student, title };
}

export const createFeeOrder = asyncHandler(async (req, res) => {
  const { inv, school, keys, amount, student, title } = await prepareFee(req);
  const reference = ref('FEE');
  const order = await rzp(keys, 'POST', '/orders', { amount: paise(amount), currency: 'INR', receipt: reference, notes: { invoiceId: String(inv._id), schoolId: String(inv.schoolId), student: student?.name || '' } });
  const op = await OnlinePayment.create({ kind: 'FEE', schoolId: inv.schoolId, branchId: inv.branchId, invoiceId: inv._id, studentId: inv.studentId, title, amount, channel: 'CHECKOUT',
    keyId: keys.keyId, mode: keyMode(keys.keyId), orderId: order.id, reference, createdBy: req.user._id });
  res.status(201).json({ success: true, data: { paymentId: op._id, checkout: {
    key: keys.keyId, order_id: order.id, amount: paise(amount), currency: 'INR', name: school.name, description: title,
    prefill: { name: req.user.name || '', email: req.user.email || '' }, notes: { invoiceId: String(inv._id) },
  } } });
});

export const verifyFeeOrder = asyncHandler(async (req, res) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
  if (!orderId || !paymentId || !signature) throw new HttpError(400, 'Payment details are missing.');
  const op = await OnlinePayment.findOne({ kind: 'FEE', orderId, schoolId: req.user.schoolId, invoiceId: req.params.id });
  if (!op) throw new HttpError(404, 'Payment not found.');
  const school = await School.findById(op.schoolId).select(`${SECRET_FIELDS}`).lean();
  const keys = schoolKeys(school);
  if (!keys || keys.keyId !== op.keyId || !checkoutSignatureOk(keys.keySecret, orderId, paymentId, signature)) throw new HttpError(400, 'Payment could not be verified. If money was taken, it will be confirmed automatically in a few minutes.');
  const done = await settle(op, { paymentId });
  res.json({ success: true, message: `Payment of ${money(done.amount)} received. Receipt ${done.receiptNo}.`, data: { payment: out(done) } });
});

export const createFeeLink = asyncHandler(async (req, res) => {
  const { inv, keys, amount, student, title } = await prepareFee(req);
  const reference = ref('FEE');
  const phone = String(req.body?.phone || '').replace(/\D/g, '').slice(-10);
  const link = await rzp(keys, 'POST', '/payment_links', {
    amount: paise(amount), currency: 'INR', accept_partial: false, description: title, reference_id: reference,
    customer: { name: req.user.name || student?.name || 'Parent', ...(req.user.email ? { email: req.user.email } : {}), ...(phone.length === 10 ? { contact: `+91${phone}` } : {}) },
    notify: { sms: false, email: false }, reminder_enable: false, expire_by: Math.floor(Date.now() / 1000) + 2 * 3600,
    callback_url: `${publicBase(req)}/api/v1/pay/return`, callback_method: 'get', notes: { invoiceId: String(inv._id), schoolId: String(inv.schoolId) },
  });
  const op = await OnlinePayment.create({ kind: 'FEE', schoolId: inv.schoolId, branchId: inv.branchId, invoiceId: inv._id, studentId: inv.studentId, title, amount, channel: 'LINK',
    keyId: keys.keyId, mode: keyMode(keys.keyId), linkId: link.id, linkUrl: link.short_url, reference, createdBy: req.user._id });
  res.status(201).json({ success: true, data: { paymentId: op._id, url: link.short_url, amount } });
});

/** Status of one payment; if it is still open, ask Razorpay (works even when no webhook is set up). */
export const feePaymentStatus = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Payment not found.');
  const filter = { _id: req.params.id, kind: 'FEE', schoolId: req.user.schoolId };
  if (['PARENT', 'STUDENT'].includes(req.user.role)) filter.createdBy = req.user._id;
  let op = await OnlinePayment.findOne(filter);
  if (!op) throw new HttpError(404, 'Payment not found.');
  if (op.status === 'CREATED') op = await refresh(op);
  res.json({ success: true, data: { payment: out(op) } });
});

/** School Admin: online payments of the school (newest first). */
export const listFeePayments = asyncHandler(async (req, res) => {
  const q = { kind: 'FEE', schoolId: req.user.schoolId };
  if (req.query.status && ['CREATED', 'PAID', 'FAILED'].includes(req.query.status)) q.status = req.query.status;
  if (req.query.invoiceId && mongoose.isValidObjectId(req.query.invoiceId)) q.invoiceId = req.query.invoiceId;
  const items = await OnlinePayment.find(q).sort({ createdAt: -1 }).limit(Math.min(200, Number(req.query.limit) || 100)).populate('studentId', 'name admissionNo').lean();
  res.json({ success: true, data: { items: items.map((p) => ({ ...out(p), invoiceId: p.invoiceId, student: p.studentId?.name || '', admissionNo: p.studentId?.admissionNo || '' })) } });
});

// =====================================================================================================
// School plan (School Admin pays the platform) – mounted outside the subscription gate
// =====================================================================================================
const addCycle = (date, cycle) => { const d = new Date(date); if (cycle === 'MONTHLY') d.setMonth(d.getMonth() + 1); else d.setFullYear(d.getFullYear() + 1); return d; };

export const billingSummary = asyncHandler(async (req, res) => {
  await syncExpired();
  const [school, current, last, plans, payments] = await Promise.all([
    School.findById(req.user.schoolId).select('name code').lean(),
    Subscription.findOne({ schoolId: req.user.schoolId, status: 'ACTIVE', endDate: { $gte: new Date() } }).sort({ endDate: -1 }).populate('planId', 'name code price billingCycle').lean(),
    Subscription.findOne({ schoolId: req.user.schoolId }).sort({ endDate: -1 }).populate('planId', 'name code price billingCycle isActive').lean(),
    SubscriptionPlan.find({ isActive: true }).sort({ price: 1 }).select('name code description price billingCycle maxStudents maxBranches modules').lean(),
    OnlinePayment.find({ kind: 'SUBSCRIPTION', schoolId: req.user.schoolId }).sort({ createdAt: -1 }).limit(20).populate('planId', 'name').lean(),
  ]);
  const sub = current || last;
  res.json({ success: true, data: {
    school, online: platformConfigured(), mode: keyMode(platformKeys().keyId),
    subscription: sub ? { _id: sub._id, status: current ? 'ACTIVE' : sub.status, plan: sub.planId ? { _id: sub.planId._id, name: sub.planId.name, price: sub.planId.price, billingCycle: sub.planId.billingCycle } : null,
      startDate: sub.startDate, endDate: sub.endDate, daysLeft: current ? Math.max(0, Math.ceil((new Date(current.endDate) - Date.now()) / 86400000)) : 0 } : null,
    plans: plans.map((p) => ({ _id: p._id, name: p.name, code: p.code, description: p.description, price: p.price, billingCycle: p.billingCycle, maxStudents: p.maxStudents, maxBranches: p.maxBranches, modules: (p.modules || []).length })),
    payments: payments.map((p) => ({ ...out(p), plan: p.planId?.name || '' })),
  } });
});

async function preparePlan(req) {
  if (!platformConfigured()) throw new HttpError(409, 'Online plan payment is not available yet. Please contact the platform team to renew.');
  const planId = req.body?.planId;
  if (!mongoose.isValidObjectId(planId)) throw new HttpError(400, 'Choose a plan.');
  const plan = await SubscriptionPlan.findOne({ _id: planId, isActive: true }).lean();
  if (!plan) throw new HttpError(404, 'This plan is not available.');
  if (!(plan.price >= 1)) throw new HttpError(409, 'This plan has no price to pay online. Please contact the platform team.');
  const school = await School.findById(req.user.schoolId).select('name code').lean();
  return { plan, school, keys: platformKeys(), title: `${plan.name} plan (${plan.billingCycle === 'MONTHLY' ? '1 month' : '1 year'}) – ${school?.name || 'School'}`.slice(0, 120) };
}

export const createPlanOrder = asyncHandler(async (req, res) => {
  const { plan, school, keys, title } = await preparePlan(req);
  const reference = ref('SUB');
  const order = await rzp(keys, 'POST', '/orders', { amount: paise(plan.price), currency: 'INR', receipt: reference, notes: { schoolId: String(req.user.schoolId), planId: String(plan._id), school: school?.name || '' } });
  const op = await OnlinePayment.create({ kind: 'SUBSCRIPTION', schoolId: req.user.schoolId, planId: plan._id, title, amount: plan.price, channel: 'CHECKOUT', keyId: keys.keyId, mode: keyMode(keys.keyId), orderId: order.id, reference, createdBy: req.user._id });
  res.status(201).json({ success: true, data: { paymentId: op._id, checkout: {
    key: keys.keyId, order_id: order.id, amount: paise(plan.price), currency: 'INR', name: 'TechQivik School', description: title,
    prefill: { name: req.user.name || '', email: req.user.email || '' }, notes: { schoolId: String(req.user.schoolId) },
  } } });
});

export const verifyPlanOrder = asyncHandler(async (req, res) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
  if (!orderId || !paymentId || !signature) throw new HttpError(400, 'Payment details are missing.');
  const op = await OnlinePayment.findOne({ kind: 'SUBSCRIPTION', orderId, schoolId: req.user.schoolId });
  if (!op) throw new HttpError(404, 'Payment not found.');
  if (!checkoutSignatureOk(platformKeys().keySecret, orderId, paymentId, signature)) throw new HttpError(400, 'Payment could not be verified. If money was taken, it will be confirmed automatically in a few minutes.');
  const done = await settle(op, { paymentId });
  res.json({ success: true, message: `Payment received. Your plan is active till ${new Date(done.validTill).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}.`, data: { payment: out(done) } });
});

export const createPlanLink = asyncHandler(async (req, res) => {
  const { plan, keys, title } = await preparePlan(req);
  const reference = ref('SUB');
  const link = await rzp(keys, 'POST', '/payment_links', {
    amount: paise(plan.price), currency: 'INR', accept_partial: false, description: title, reference_id: reference,
    customer: { name: req.user.name || 'School Admin', ...(req.user.email ? { email: req.user.email } : {}) },
    notify: { sms: false, email: false }, reminder_enable: false, expire_by: Math.floor(Date.now() / 1000) + 2 * 3600,
    callback_url: `${publicBase(req)}/api/v1/pay/return`, callback_method: 'get', notes: { schoolId: String(req.user.schoolId), planId: String(plan._id) },
  });
  const op = await OnlinePayment.create({ kind: 'SUBSCRIPTION', schoolId: req.user.schoolId, planId: plan._id, title, amount: plan.price, channel: 'LINK', keyId: keys.keyId, mode: keyMode(keys.keyId), linkId: link.id, linkUrl: link.short_url, reference, createdBy: req.user._id });
  res.status(201).json({ success: true, data: { paymentId: op._id, url: link.short_url, amount: plan.price } });
});

export const planPaymentStatus = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Payment not found.');
  let op = await OnlinePayment.findOne({ _id: req.params.id, kind: 'SUBSCRIPTION', schoolId: req.user.schoolId });
  if (!op) throw new HttpError(404, 'Payment not found.');
  if (op.status === 'CREATED') op = await refresh(op);
  res.json({ success: true, data: { payment: out(op) } });
});

/** Super Admin: plan payments made online by schools. */
export const listPlanPayments = asyncHandler(async (req, res) => {
  const q = { kind: 'SUBSCRIPTION' };
  if (req.query.status && ['CREATED', 'PAID', 'FAILED'].includes(req.query.status)) q.status = req.query.status; else q.status = 'PAID';
  const items = await OnlinePayment.find(q).sort({ createdAt: -1 }).limit(200).populate('schoolId', 'name code city').populate('planId', 'name').lean();
  res.json({ success: true, data: { online: platformConfigured(), mode: keyMode(platformKeys().keyId), items: items.map((p) => ({ ...out(p), school: p.schoolId?.name || '', schoolCode: p.schoolId?.code || '', plan: p.planId?.name || '' })) } });
});

// =====================================================================================================
// Settling a payment (idempotent: checkout verify, return page, webhook and status checks can all arrive)
// =====================================================================================================
async function keysFor(op) {
  if (op.kind === 'SUBSCRIPTION') return platformKeys();
  const school = await School.findById(op.schoolId).select(`${SECRET_FIELDS}`).lean();
  const k = schoolKeys(school);
  if (k && k.keyId === op.keyId) return k;
  // Settings changed since: still read the secret, even if online payment was switched off.
  const p = school?.onlinePayments || {};
  if (p.keyId === op.keyId) { return { keyId: p.keyId, keySecret: openSecret(p.keySecretEnc), webhookSecret: openSecret(p.webhookSecretEnc) }; }
  return null;
}

/** Ask Razorpay whether an open payment has been paid. */
async function refresh(op) {
  const keys = await keysFor(op);
  if (!keys?.keySecret) return op;
  try {
    if (op.linkId) {
      const link = await rzp(keys, 'GET', `/payment_links/${op.linkId}`);
      const paid = (link.payments || []).find((p) => p.status === 'captured');
      if (link.status === 'paid' || paid) return settle(op, { paymentId: paid?.payment_id || paid?.id || '', method: paid?.method });
      if (['expired', 'cancelled'].includes(link.status)) { op.status = 'FAILED'; await op.save(); }
    } else if (op.orderId) {
      const list = await rzp(keys, 'GET', `/orders/${op.orderId}/payments`);
      const paid = (list.items || []).find((p) => p.status === 'captured');
      if (paid) return settle(op, { paymentId: paid.id, method: paid.method });
    }
  } catch (e) { console.error('[pay] refresh', String(op._id), e.message); }
  return op;
}

async function settle(op, { paymentId = '', method = '' }) {
  if (op.status === 'PAID') return op;
  const claimed = await OnlinePayment.findOneAndUpdate({ _id: op._id, status: { $ne: 'PAID' } },
    { $set: { status: 'PAID', paymentId: paymentId || op.paymentId || '', method: method || op.method || '', paidAt: new Date(), receiptNo: op.receiptNo || receiptNo() } }, { new: true });
  if (!claimed) return OnlinePayment.findById(op._id);
  try {
    if (claimed.kind === 'FEE') await applyFee(claimed);
    else await applyPlan(claimed);
  } catch (e) {
    console.error('[pay] apply failed', String(claimed._id), e.message);
    await OnlinePayment.updateOne({ _id: claimed._id }, { $set: { status: 'CREATED' } }); // try again on the next check
    throw new HttpError(500, 'Payment received but could not be recorded yet. It will be recorded automatically – please check again in a minute.');
  }
  return OnlinePayment.findById(claimed._id);
}

async function applyFee(op) {
  const tag = op.paymentId || op.reference;
  // Push the payment only once, even if two requests arrive together.
  const r = await FeeInvoice.updateOne({ _id: op.invoiceId, schoolId: op.schoolId, 'payments.ref': { $ne: tag } }, {
    $push: { payments: { amount: op.amount, mode: 'ONLINE', ref: tag, receiptNo: op.receiptNo, paidAt: op.paidAt, approvalStatus: 'APPROVED', reportedBy: op.createdBy, approvedAt: op.paidAt } },
    $inc: { paid: op.amount },
  });
  if (!r.modifiedCount) return;
  const inv = await FeeInvoice.findById(op.invoiceId);
  inv.status = inv.paid >= inv.amount - (inv.discount || 0) ? 'PAID' : 'PARTIAL';
  await inv.save();
  await scheduleFeeDueNotifications([typeof inv.toObject === 'function' ? inv.toObject() : inv], op.createdBy).catch(() => {});
  // Tell the family and the School Admins.
  const student = await Student.findById(inv.studentId).select('name parentIds userId').lean();
  const parents = student ? await Parent.find({ _id: { $in: student.parentIds || [] }, schoolId: inv.schoolId }).select('userId').lean() : [];
  const family = [...parents.map((p) => p.userId), student?.userId, op.createdBy].filter(Boolean);
  const admins = (await User.find({ schoolId: inv.schoolId, role: 'SCHOOL_ADMIN', isActive: true }).select('_id').lean()).map((u) => u._id);
  const base = { schoolId: inv.schoolId, branchId: inv.branchId, audience: 'TARGETED', fromDate: today(), source: 'FEE_PAYMENT' };
  await Notification.create({ ...base, title: 'Payment received', body: `${money(op.amount)} paid online for ${inv.title || 'fees'} (${student?.name || 'student'}). Receipt ${op.receiptNo}.`, recipientUserIds: [...new Set(family.map(String))] });
  if (admins.length) await Notification.create({ ...base, title: 'Online fee payment', body: `${student?.name || 'A student'}: ${money(op.amount)} for ${inv.title || 'fees'} (receipt ${op.receiptNo}).`, recipientUserIds: admins });
  deliverDueNotifications({ schoolId: inv.schoolId }).catch((e) => console.error('[push]', e.message));
}

async function applyPlan(op) {
  await syncExpired();
  const plan = await SubscriptionPlan.findById(op.planId).lean();
  if (!plan) throw new Error('Plan not found');
  const current = await Subscription.findOne({ schoolId: op.schoolId, status: 'ACTIVE', endDate: { $gte: new Date() } }).sort({ endDate: -1 });
  let sub;
  if (current && String(current.planId) === String(plan._id)) {
    current.endDate = addCycle(current.endDate, plan.billingCycle);   // same plan: add one more period
    await current.save();
    sub = current;
  } else {
    const active = new Set(await activeModuleKeys());
    const start = new Date();
    sub = await Subscription.create({ schoolId: op.schoolId, planId: plan._id, status: 'ACTIVE', startDate: start, endDate: addCycle(start, plan.billingCycle), amount: plan.price,
      modules: (plan.modules || []).filter((k) => active.has(k)), maxStudents: plan.maxStudents, maxBranches: plan.maxBranches, createdBy: op.createdBy });
    await retireOtherActive(op.schoolId, sub._id, 'RENEWED');
  }
  await OnlinePayment.updateOne({ _id: op._id }, { $set: { subscriptionId: sub._id, validTill: sub.endDate } });
}

// =====================================================================================================
// Public: return page after a payment link, and webhooks
// =====================================================================================================
const page = (ok, title, text) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f1f5f9;display:grid;place-items:center;min-height:100vh;color:#0f172a}
.c{background:#fff;border-radius:24px;padding:32px 26px;max-width:360px;margin:20px;text-align:center;box-shadow:0 20px 50px rgba(15,23,42,.12)}
.i{width:72px;height:72px;border-radius:50%;margin:0 auto 14px;display:grid;place-items:center;font-size:38px;color:#fff;background:${ok ? '#16a34a' : '#f59e0b'}}
h1{font-size:22px;margin:0 0 8px}p{color:#475569;line-height:1.5;margin:0 0 6px}.s{font-size:13px;color:#64748b;margin-top:14px}</style></head>
<body><div class="c"><div class="i">${ok ? '✓' : '!'}</div><h1>${title}</h1><p>${text}</p><p class="s">You can close this page and go back to the TechQivik School app.</p></div></body></html>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const paymentReturn = asyncHandler(async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  const op = q.razorpay_payment_link_id ? await OnlinePayment.findOne({ linkId: String(q.razorpay_payment_link_id) }) : null;
  if (!op) return res.status(404).send(page(false, 'Payment not found', 'We could not find this payment. If money was taken, the school will see it shortly.'));
  const keys = await keysFor(op);
  if (q.razorpay_payment_link_status === 'paid' && keys?.keySecret && linkSignatureOk(keys.keySecret, q)) {
    let done = op;
    try { done = await settle(op, { paymentId: String(q.razorpay_payment_id || '') }); } catch { /* recorded on the next status check */ }
    const extra = done.kind === 'SUBSCRIPTION' && done.validTill ? ` Your plan is active till ${new Date(done.validTill).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}.` : '';
    return res.send(page(true, 'Payment successful', `${esc(money(done.amount))} paid for ${esc(done.title)}. Receipt ${esc(done.receiptNo || '')}.${esc(extra)}`));
  }
  const fresh = await refresh(op);
  if (fresh.status === 'PAID') return res.send(page(true, 'Payment successful', `${esc(money(fresh.amount))} paid for ${esc(fresh.title)}. Receipt ${esc(fresh.receiptNo || '')}.`));
  res.send(page(false, 'Payment not completed', 'The payment was not completed. No money was taken from this attempt – you can try again from the app.'));
});

/** Razorpay webhooks (raw body). Events: payment_link.paid, order.paid, payment.captured */
async function handleWebhook(req, res, secretOf, owns = () => true) {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  const secret = await secretOf();
  if (!webhookSignatureOk(secret, raw, req.get('x-razorpay-signature'))) return res.status(400).json({ success: false, message: 'Invalid signature.' });
  let evt; try { evt = JSON.parse(raw); } catch { return res.status(400).json({ success: false, message: 'Bad JSON.' }); }
  const pay = evt?.payload?.payment?.entity || {};
  const linkId = evt?.payload?.payment_link?.entity?.id;
  const orderId = evt?.payload?.order?.entity?.id || pay.order_id;
  let op = null;
  if (linkId) op = await OnlinePayment.findOne({ linkId });
  if (!op && orderId) op = await OnlinePayment.findOne({ orderId });
  if (op && !owns(op)) op = null;
  if (op && ['payment_link.paid', 'order.paid', 'payment.captured'].includes(evt.event)) {
    try { await settle(op, { paymentId: pay.id || '', method: pay.method || '' }); } catch (e) { return res.status(500).json({ success: false, message: e.message }); }
  }
  res.json({ success: true });
}
export const schoolWebhook = asyncHandler(async (req, res) => handleWebhook(req, res, async () => {
  if (!mongoose.isValidObjectId(req.params.schoolId)) return '';
  const school = await School.findById(req.params.schoolId).select(`${SECRET_FIELDS}`).lean();
  return openSecret(school?.onlinePayments?.webhookSecretEnc);
}, (op) => op.kind === 'FEE' && String(op.schoolId) === String(req.params.schoolId)));
export const platformWebhook = asyncHandler(async (req, res) => handleWebhook(req, res, async () => platformKeys().webhookSecret, (op) => op.kind === 'SUBSCRIPTION'));

