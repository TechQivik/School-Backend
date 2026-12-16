import { Parent, Student } from '../models/academic.models.js';
import { FeeInvoice, Notification } from '../models/ops.models.js';

const startOfDay = (value) => {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
};

export async function scheduleFeeDueNotifications(invoices, createdBy) {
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
