import { Student, Teacher, Admission, ClassRoom } from '../models/academic.models.js';
import { Attendance, Leave, Homework, Exam, Mark, FeeStructure, FeeInvoice, Payroll } from '../models/ops.models.js';
import mongoose from 'mongoose';
import Branch from '../models/Branch.js';
import School from '../models/School.js';
import { buildInvoicePdf } from '../utils/invoicePdf.js';
import { validateRecord } from '../utils/validation.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { gradeFor, percentage } from '../utils/grading.js';
import { isFamily, loadFamily, ownsStudent } from '../utils/family.js';

const day = (d) => { const x = new Date(d); x.setUTCHours(0, 0, 0, 0); return x; };
const scopeBranch = (req) => (req.user.role === 'SCHOOL_ADMIN' ? req.body.branchId : req.user.branchId);

// ---- Attendance: one document per (type, date, class) -> upsert makes re-marking idempotent
export const markAttendance = asyncHandler(async (req, res) => {
  const { type, date, classId, records } = req.body || {};
  if (!['STUDENT', 'STAFF'].includes(type) || !date || !Array.isArray(records) || !records.length) throw new HttpError(400, 'type, date and records are required.');
  const branchId = scopeBranch(req); if (!branchId) throw new HttpError(400, 'branchId is required.');
  if (type === 'STUDENT' && !classId) throw new HttpError(400, 'classId is required for student attendance.');
  const doc = await Attendance.findOneAndUpdate(
    { schoolId: req.user.schoolId, branchId, type, date: day(date), classId: classId || null },
    { $set: { records, createdBy: req.user._id } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  res.json({ success: true, data: { attendance: doc } });
});
// GET /school/attendance?type=STUDENT&date=2026-12-10&classId=...   (STAFF: &branchId=... for the school admin)
// Returns everyone who should be on the sheet together with the status already saved for that day (null = not marked yet).
export const attendanceSheet = asyncHandler(async (req, res) => {
  const { type = 'STUDENT', date, classId } = req.query;
  if (!['STUDENT', 'STAFF'].includes(type)) throw new HttpError(400, 'type must be STUDENT or STAFF.');
  if (!date || Number.isNaN(new Date(date).getTime())) throw new HttpError(400, 'A valid date is required.');
  const schoolId = req.user.schoolId; let branchId, people;
  if (type === 'STUDENT') {
    if (!mongoose.isValidObjectId(classId)) throw new HttpError(400, 'classId is required for student attendance.');
    const cls = await ClassRoom.findOne({ _id: classId, ...branchFilter(req) }).select('branchId').lean();
    if (!cls) throw new HttpError(404, 'Class not found.');
    branchId = cls.branchId;
    people = (await Student.find({ schoolId, branchId, classId, status: 'ACTIVE' }).sort({ name: 1 }).select('name admissionNo').lean()).map((p) => ({ personId: p._id, name: p.name, idNo: p.admissionNo }));
  } else {
    branchId = req.user.role === 'SCHOOL_ADMIN' ? req.query.branchId : req.user.branchId;
    if (!mongoose.isValidObjectId(branchId) || !(await Branch.exists({ _id: branchId, schoolId }))) throw new HttpError(400, 'A valid branch is required for staff attendance.');
    people = (await Teacher.find({ schoolId, branchId }).sort({ name: 1 }).select('name staffId').lean()).map((p) => ({ personId: p._id, name: p.name, idNo: p.staffId }));
  }
  const doc = await Attendance.findOne({ schoolId, branchId, type, date: day(date), classId: type === 'STUDENT' ? classId : null }).lean();
  const saved = new Map((doc?.records || []).map((r) => [String(r.personId), r]));
  res.json({ success: true, data: { date, type, classId: type === 'STUDENT' ? classId : null, branchId, marked: !!doc, people: people.map((p) => ({ ...p, status: saved.get(String(p.personId))?.status || null, remark: saved.get(String(p.personId))?.remark || '' })) } });
});
export const attendanceSummary = asyncHandler(async (req, res) => {
  const { from, to, type = 'STUDENT' } = req.query;
  const match = { ...branchFilter(req), type, date: { $gte: day(from || '1970-01-01'), $lte: day(to || Date.now()) } };
  if (req.query.classId) { if (!mongoose.isValidObjectId(req.query.classId)) throw new HttpError(400, 'Invalid classId.'); match.classId = new mongoose.Types.ObjectId(req.query.classId); }
  const rows = await Attendance.aggregate([{ $match: match }, { $unwind: '$records' },
    { $group: { _id: { person: '$records.personId', status: '$records.status' }, n: { $sum: 1 } } }]);
  const byPerson = {};
  for (const r of rows) { const k = String(r._id.person); (byPerson[k] ||= { total: 0 })[r._id.status] = r.n; byPerson[k].total += r.n; }
  for (const v of Object.values(byPerson)) v.percentage = +(((v.PRESENT || 0) + (v.LATE || 0) + 0.5 * (v.HALF_DAY || 0)) / v.total * 100).toFixed(1);
  res.json({ success: true, data: { summary: byPerson } });
});

// ---- Leave: approving a STUDENT/STAFF leave
export const decideLeave = asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  if (!['APPROVED', 'REJECTED'].includes(status)) throw new HttpError(400, 'status must be APPROVED or REJECTED.');
  const leave = await Leave.findOneAndUpdate({ _id: req.params.id, ...branchFilter(req), status: 'PENDING' }, { status, decidedBy: req.user._id }, { new: true });
  if (!leave) throw new HttpError(404, 'Pending leave not found.');
  res.json({ success: true, data: { leave } });
});

// ---- Parent signature on homework (idempotent per student)
export const signHomework = asyncHandler(async (req, res) => {
  let { studentId, parentId } = req.body || {};
  const hw = await Homework.findOne({ _id: req.params.id, ...branchFilter(req) });
  if (!hw) throw new HttpError(404, 'Homework not found.');
  if (req.user.role === 'PARENT') {
    // A parent signs only for their own child, in that child's class; the parent id comes from the login.
    const family = await loadFamily(req);
    const child = family.students.find((st) => String(st._id) === String(studentId));
    if (!child || String(child.classId) !== String(hw.classId)) throw new HttpError(403, 'You can only sign homework for your own child.');
    parentId = family.parent?._id;
  }
  if (!hw.signatures.some((s) => String(s.studentId) === String(studentId))) hw.signatures.push({ studentId, parentId, signedAt: new Date() });
  await hw.save();
  res.json({ success: true, data: { signed: hw.signatures.length } });
});

// ---- Admission -> Student (offline and online admissions share this flow)
export const enrollAdmission = asyncHandler(async (req, res) => {
  const { admissionNo, classId } = req.body || {};
  if (!admissionNo || !classId) throw new HttpError(400, 'admissionNo and classId are required.');
  const adm = await Admission.findOne({ _id: req.params.id, ...branchFilter(req) });
  if (!adm) throw new HttpError(404, 'Admission not found.');
  if (adm.status !== 'APPROVED') throw new HttpError(409, 'Only APPROVED admissions can be enrolled.');
  const cls = await ClassRoom.findOne({ _id: classId, schoolId: req.user.schoolId, branchId: adm.branchId });
  if (!cls) throw new HttpError(404, 'Class not found in this branch.');
  if (cls.capacity && (await Student.countDocuments({ classId, status: 'ACTIVE' })) >= cls.capacity) throw new HttpError(409, 'Class is full.');
  await validateRecord('students', Student, req, { admissionNo, classId }, null, adm.branchId); // admission number must be unique
  const student = await Student.create({ schoolId: adm.schoolId, branchId: adm.branchId, admissionNo, name: adm.applicantName, dob: adm.dob, classId, createdBy: req.user._id });
  adm.status = 'ENROLLED'; adm.studentId = student._id; await adm.save();
  res.status(201).json({ success: true, data: { student } });
});

// ---- Exams: marks entry validates against the exam schedule's max marks
export const enterMarks = asyncHandler(async (req, res) => {
  const { examId, subjectId, entries } = req.body || {};
  const exam = await Exam.findOne({ _id: examId, ...branchFilter(req) });
  if (!exam) throw new HttpError(404, 'Exam not found.');
  if (exam.published) throw new HttpError(409, 'Results are published; marks are locked.');
  const slot = exam.schedule.find((s) => String(s.subjectId) === String(subjectId));
  if (!slot) throw new HttpError(400, 'Subject is not part of this exam.');
  const bad = (entries || []).find((e) => !e.absent && (e.marks < 0 || e.marks > slot.maxMarks));
  if (bad) throw new HttpError(400, `Marks must be between 0 and ${slot.maxMarks}.`);
  await Mark.bulkWrite(entries.map((e) => ({ updateOne: {
    filter: { examId, studentId: e.studentId, subjectId },
    update: { $set: { marks: e.absent ? 0 : e.marks, absent: !!e.absent }, $setOnInsert: { schoolId: exam.schoolId, branchId: exam.branchId, createdBy: req.user._id } }, upsert: true } })));
  res.json({ success: true, message: 'Marks saved.' });
});
export const examResults = asyncHandler(async (req, res) => {
  const exam = await Exam.findOne({ _id: req.params.id, ...branchFilter(req) }).lean();
  if (!exam) throw new HttpError(404, 'Exam not found.');
  if (!exam.published && req.user.role !== 'SCHOOL_ADMIN') throw new HttpError(403, 'Results are not published yet.');
  if (isFamily(req) && !(await loadFamily(req)).classIds.some((id) => String(id) === String(exam.classId))) throw new HttpError(404, 'Exam not found.');
  const cls = await ClassRoom.findById(exam.classId).lean();
  const marks = await Mark.find({ examId: exam._id }).lean();
  const slotBySubject = Object.fromEntries(exam.schedule.map((s) => [String(s.subjectId), s]));
  const students = {};
  for (const m of marks) {
    const slot = slotBySubject[String(m.subjectId)]; if (!slot) continue;
    const s = (students[String(m.studentId)] ||= { studentId: m.studentId, subjects: [], total: 0, max: 0, passed: true });
    const pass = !m.absent && m.marks >= (slot.passMarks ?? slot.maxMarks * 0.35);
    s.subjects.push({ subjectId: m.subjectId, marks: m.marks, absent: m.absent, grade: gradeFor(cls.board, m.marks, slot.maxMarks), pass });
    s.total += m.marks; s.max += slot.maxMarks; s.passed &&= pass;
  }
  let list = Object.values(students).map((s) => ({ ...s, percentage: +percentage(s.total, s.max).toFixed(2), grade: gradeFor(cls.board, s.total, s.max), result: s.passed ? 'PASS' : 'FAIL' }))
    .sort((a, b) => b.total - a.total).map((s, i) => ({ ...s, rank: i + 1 }));
  // Parents and students see only their own child's result (rank still reflects the whole class).
  if (isFamily(req)) {
    const family = await loadFamily(req);
    list = list.filter((r) => ownsStudent(family, r.studentId));
  }
  res.json({ success: true, data: { board: cls.board, results: list } });
});
export const publishExam = asyncHandler(async (req, res) => {
  const exam = await Exam.findOneAndUpdate({ _id: req.params.id, ...branchFilter(req) }, { published: true }, { new: true });
  if (!exam) throw new HttpError(404, 'Exam not found.');
  res.json({ success: true, data: { exam } });
});

// ---- Fees: generate invoices from a structure, then record payments with receipt numbers
export const generateInvoices = asyncHandler(async (req, res) => {
  const fs = await FeeStructure.findOne({ _id: req.params.id, ...branchFilter(req) });
  if (!fs) throw new HttpError(404, 'Fee structure not found.');
  const comps = (fs.components || []).filter((c) => c.title && Number(c.amount) > 0);
  if (!comps.length) throw new HttpError(400, 'This fee structure has no fee components. Edit it and add at least one component with a title and an amount.');
  const students = await Student.find({ schoolId: fs.schoolId, branchId: fs.branchId, status: 'ACTIVE', ...(fs.classId ? { classId: fs.classId } : {}) }).select('_id').lean();
  if (!students.length) throw new HttpError(400, fs.classId ? 'There are no active students in the class chosen for this fee structure.' : 'There are no active students in this branch yet.');
  const ops = [];
  for (const st of students) for (const c of comps) {
    ops.push({ updateOne: { filter: { studentId: st._id, structureId: fs._id, title: c.title },
      update: { $setOnInsert: { schoolId: fs.schoolId, branchId: fs.branchId, amount: c.amount, dueDate: c.dueDate, createdBy: req.user._id } }, upsert: true } });
  }
  const r = await FeeInvoice.bulkWrite(ops);
  const created = r.upsertedCount || 0, existing = ops.length - created;
  res.json({ success: true, message: created ? `${created} invoice(s) created for ${students.length} student(s)${existing ? `; ${existing} already existed` : ''}.` : `Nothing new to create: all ${existing} invoice(s) already exist.`, data: { created, existing, students: students.length } });
});

// GET /school/fee-invoices/:id/pdf — downloadable invoice with the payment history.
export const invoicePdf = asyncHandler(async (req, res) => {
  const inv = await FeeInvoice.findOne({ _id: req.params.id, schoolId: req.user.schoolId }).lean();
  if (!inv) throw new HttpError(404, 'Invoice not found.');
  if (['PARENT', 'STUDENT'].includes(req.user.role)) {
    const family = await loadFamily(req);
    if (!family.students.some((st) => String(st._id) === String(inv.studentId))) throw new HttpError(404, 'Invoice not found.');
  } else if (req.user.role !== 'SCHOOL_ADMIN' && String(inv.branchId) !== String(req.user.branchId)) throw new HttpError(404, 'Invoice not found.');
  const [school, student] = await Promise.all([School.findById(inv.schoolId).select('name city state').lean(), Student.findById(inv.studentId).select('name admissionNo classId').lean()]);
  const cls = student?.classId ? await ClassRoom.findById(student.classId).select('name section').lean() : null;
  const buf = buildInvoicePdf({ inv, school, student, cls });
  const safe = `${student?.name || 'student'}-${inv.title || 'invoice'}`.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Invoice-${safe}.pdf"`);
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
});
export const recordPayment = asyncHandler(async (req, res) => {
  const { amount, mode = 'CASH', ref } = req.body || {};
  if (!(amount > 0)) throw new HttpError(400, 'A positive amount is required.');
  const inv = await FeeInvoice.findOne({ _id: req.params.id, ...branchFilter(req) });
  if (!inv) throw new HttpError(404, 'Invoice not found.');
  const due = inv.amount - inv.discount - inv.paid;
  if (amount > due) throw new HttpError(400, `Amount exceeds balance due (${due}).`);
  const receiptNo = `RCT-${Date.now().toString(36).toUpperCase()}`;
  inv.payments.push({ amount, mode, ref, receiptNo }); inv.paid += amount;
  inv.status = inv.paid >= inv.amount - inv.discount ? 'PAID' : 'PARTIAL';
  await inv.save();
  res.json({ success: true, data: { invoice: inv, receiptNo } });
});
export const feeDues = asyncHandler(async (req, res) => {
  const rows = await FeeInvoice.aggregate([{ $match: { ...branchFilter(req), status: { $ne: 'PAID' } } },
    { $group: { _id: '$studentId', due: { $sum: { $subtract: [{ $subtract: ['$amount', '$discount'] }, '$paid'] } }, invoices: { $sum: 1 } } }, { $sort: { due: -1 } }]);
  res.json({ success: true, data: { items: rows } });
});

// ---- Payroll: net = basic + allowances - deductions - LOP (from staff attendance)
export const runPayroll = asyncHandler(async (req, res) => {
  const { month, branchId = req.user.branchId } = req.body || {}; // "2026-12"
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new HttpError(400, 'month must be YYYY-MM.');
  const from = new Date(`${month}-01T00:00:00Z`), to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1);
  const days = Math.round((to - from) / 86400000);
  const teachers = await Teacher.find({ schoolId: req.user.schoolId, ...(branchId ? { branchId } : {}) }).lean();
  const att = await Attendance.aggregate([{ $match: { schoolId: req.user.schoolId, type: 'STAFF', date: { $gte: from, $lt: to } } }, { $unwind: '$records' },
    { $match: { 'records.status': 'ABSENT' } }, { $group: { _id: '$records.personId', lop: { $sum: 1 } } }]);
  const lop = Object.fromEntries(att.map((a) => [String(a._id), a.lop]));
  for (const t of teachers) {
    const lopDays = lop[String(t._id)] || 0;
    const net = Math.max(0, Math.round(t.basicSalary - (t.basicSalary / days) * lopDays));
    await Payroll.updateOne({ schoolId: t.schoolId, teacherId: t._id, month, status: 'DRAFT' },
      { $set: { basic: t.basicSalary, lopDays, net, branchId: t.branchId } }, { upsert: true });
  }
  res.json({ success: true, message: `Payroll drafted for ${teachers.length} staff.` });
});

// ---- Multi-branch: enforce the plan's branch limit
export const createBranchWithLimit = asyncHandler(async (req, res) => {
  const { name, code, address = '', city = '' } = req.body || {};
  if (!name || !code) throw new HttpError(400, 'name and code are required.');
  const max = req.tenant.subscription.maxBranches ?? Infinity;
  if (!req.tenant.modules.has('MULTI_BRANCH') && (await Branch.countDocuments({ schoolId: req.user.schoolId })) >= 1) throw new HttpError(403, 'Multi-branch is not in your plan.');
  if ((await Branch.countDocuments({ schoolId: req.user.schoolId })) >= max) throw new HttpError(403, 'Branch limit reached for your plan.');
  const branch = await Branch.create({ schoolId: req.user.schoolId, name, code, address, city });
  res.status(201).json({ success: true, data: { branch } });
});
