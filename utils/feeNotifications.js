import { Parent, Student } from '../models/academic.models.js';
import { FeeInvoice, Notification } from '../models/ops.models.js';

export const FEE_NOTIFICATION_SOURCES = ['FEE_INVOICE', 'FEE_DUE', 'FEE_PAYMENT'];

const startOfDay = (value) => {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
};

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const dmy = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const balanceOf = (i) => Number(i.amount) - Number(i.discount || 0) - Number(i.paid || 0);

/** Parent logins (and the student's own login) of each student. */
async function familyUsers(schoolId, studentIds) {
  const students = await Student.find({ schoolId, _id: { $in: studentIds } }).select('_id name parentIds userId').lean();
  const parents = await Parent.find({ schoolId, _id: { $in: students.flatMap((s) => s.parentIds || []) }, userId: { $ne: null } }).select('_id userId').lean();
  const byParent = new Map(parents.map((p) => [String(p._id), p.userId]));
  return new Map(students.map((s) => [String(s._id), { name: s.name, users: [...new Set((s.parentIds || []).map((id) => byParent.get(String(id))).filter(Boolean).map(String))] }]));
}
function newInvoiceText(name, list) {
  const parts = list.map((i) => `${i.title || 'Fee'} ${money(balanceOf(i))}${i.dueDate ? ` (due ${dmy(i.dueDate)})` : ''}`);
  return { title: list.length > 1 ? `${list.length} new fee invoices` : 'New fee invoice', body: `${name ? name + ': ' : ''}${parts.join(', ')}. Tap to view and pay.` };
}

/**
 * Sheet 24 Dec (web #60): when invoices are created (one, bulk, fee structure, transport), the family gets one
 * notification per student straight away (push + notice list), listing that student's new invoices.
 */
export async function announceNewInvoices(invoices, createdBy) {
  const list = invoices.filter((i) => balanceOf(i) > 0);
  if (!list.length) return;
  const schoolId = list[0].schoolId;
  const fam = await familyUsers(schoolId, [...new Set(list.map((i) => String(i.studentId)))]);
  const byStudent = new Map();
  for (const i of list) { const k = String(i.studentId); (byStudent.get(k) || byStudent.set(k, []).get(k)).push(i); }
  const docs = [];
  for (const [sid, rows] of byStudent) {
    const f = fam.get(sid);
    if (!f?.users.length) continue;
    docs.push({ schoolId, branchId: rows[0].branchId, ...newInvoiceText(f.name, rows), audience: 'TARGETED', recipientUserIds: f.users, fromDate: new Date(),
      source: 'FEE_INVOICE', invoiceIds: rows.map((r) => r._id), createdBy });
  }
  if (docs.length) await Notification.insertMany(docs);
}

/** Sheet 24 Dec (mobile #10): an invoice is deleted -> its notices go too (new-invoice notice keeps the other invoices). */
export async function removeInvoiceNotifications(invoice) {
  const id = invoice._id;
  await Notification.deleteMany({ schoolId: invoice.schoolId, $or: [{ _id: invoice.dueNotificationId || null }, { invoiceIds: id, source: { $ne: 'FEE_INVOICE' } }] });
  const shared = await Notification.find({ schoolId: invoice.schoolId, source: 'FEE_INVOICE', invoiceIds: id }).lean();
  for (const n of shared) {
    const rest = (n.invoiceIds || []).filter((x) => String(x) !== String(id));
    if (!rest.length) { await Notification.deleteOne({ _id: n._id }); continue; }
    const rows = await FeeInvoice.find({ _id: { $in: rest } }).lean();
    if (!rows.length) { await Notification.deleteOne({ _id: n._id }); continue; }
    const fam = await familyUsers(invoice.schoolId, [invoice.studentId]);
    await Notification.updateOne({ _id: n._id }, { $set: { invoiceIds: rows.map((r) => r._id), ...newInvoiceText(fam.get(String(invoice.studentId))?.name, rows) } });
  }
}

export async function scheduleFeeDueNotifications(invoices, createdBy, { announce = false } = {}) {
  if (announce) await announceNewInvoices(invoices, createdBy);
  const dueInvoices = invoices.filter((invoice) => invoice.dueDate);
  if (!dueInvoices.length) return;
  const students = await Student.find({ schoolId: dueInvoices[0].schoolId, _id: { $in: dueInvoices.map((invoice) => invoice.studentId) } }).select('_id parentIds').lean();
  const studentById = new Map(students.map((student) => [String(student._id), student]));
  const parentIds = [...new Set(students.flatMap((student) => student.parentIds || []).map(String))];
  const parents = await Parent.find({ schoolId: dueInvoices[0].schoolId, _id: { $in: parentIds }, userId: { $ne: null } }).select('_id userId').lean();
  const userByParentId = new Map(parents.map((parent) => [String(parent._id), parent.userId]));
  const parentsByStudent = new Map(students.map((student) => [String(student._id), (student.parentIds || []).map((id) => userByParentId.get(String(id))).filter(Boolean)]));
  for (const invoice of dueInvoices) {
    const recipientUserIds = parentsByStudent.get(String(invoice.studentId)) || [];
    const balance = Number(invoice.amount) - Number(invoice.discount || 0) - Number(invoice.paid || 0);
    if (!recipientUserIds.length || balance <= 0) {
      if (invoice.dueNotificationId) await Notification.updateOne({ _id: invoice.dueNotificationId }, { $set: { toDate: startOfDay(new Date(Date.now() - 86400000)) } });
      continue;
    }
    const dueDate = startOfDay(invoice.dueDate);
    const fromDate = new Date(dueDate);
    fromDate.setUTCDate(fromDate.getUTCDate() - 1);
    const values = {
      schoolId: invoice.schoolId,
      branchId: invoice.branchId,
      title: 'Fee payment due soon',
      body: `${invoice.title || 'Fee invoice'} has ₹${balance.toLocaleString('en-IN')} due on ${dueDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.`,
      audience: 'TARGETED',
      recipientUserIds: [...new Set(recipientUserIds.map(String))],
      fromDate,
      toDate: dueDate,
      source: 'FEE_DUE',
      invoiceIds: [invoice._id],
      createdBy,
    };
    if (invoice.dueNotificationId) {
      await Notification.updateOne({ _id: invoice.dueNotificationId }, { $set: values });
    } else {
      const notification = await Notification.create(values);
      await FeeInvoice.updateOne({ _id: invoice._id }, { $set: { dueNotificationId: notification._id } });
    }
  }
}
