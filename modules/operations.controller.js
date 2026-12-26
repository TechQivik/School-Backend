import { Student, Teacher, Parent, Admission, ClassRoom, Subject } from '../models/academic.models.js';
import { Attendance, Leave, Homework, Exam, Mark, FeeStructure, FeeInvoice, Payroll, InventoryItem, TransportRoute, Notification } from '../models/ops.models.js';
import mongoose from 'mongoose';
import Branch from '../models/Branch.js';
import School from '../models/School.js';
import { buildInvoicePdf } from '../utils/invoicePdf.js';
import { Pdf } from '../utils/pdf.js';
import { validateRecord } from '../utils/validation.js';
import { normalizeRecord, sessionsOf, statusOf } from '../utils/attendance.js';
import { xlsxBuffer } from '../utils/xlsx.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { gradeFor, percentage } from '../utils/grading.js';
import { isFamily, loadFamily, ownsStudent } from '../utils/family.js';
import { syncStudentParent } from '../utils/studentParent.js';
import { scheduleFeeDueNotifications } from '../utils/feeNotifications.js';
import User from '../models/User.js';
import { sendToUsers } from '../utils/push.js';
import { teacherClassIds } from '../utils/teacherScope.js';
import { isSchoolAdminRole } from '../utils/roles.js';

const day = (d) => { const x = new Date(d); x.setUTCHours(0, 0, 0, 0); return x; };
const scopeBranch = (req) => (isSchoolAdminRole(req.user) ? req.body.branchId : req.user.branchId);

// ---- Attendance: one document per (type, date, class) -> upsert makes re-marking idempotent
export const STAFF_LOCK_DAYS = 30;
const istToday = () => day(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
/** Staff attendance older than 30 days cannot be changed. */
export const staffLocked = (date) => day(date).getTime() < istToday().getTime() - STAFF_LOCK_DAYS * 864e5;
const STAFF_CATEGORIES = ['TEACHER', 'OFFICE_STAFF'];
const staffCategoryFilter = (cat) => (cat === 'OFFICE_STAFF' ? { staffCategory: 'OFFICE_STAFF' } : cat === 'TEACHER' ? { staffCategory: { $ne: 'OFFICE_STAFF' } } : {});
const sessionText = (rec) => { if (!rec) return 'Not marked'; const ss = sessionsOf(rec), st = statusOf(ss); return st === 'PARTIAL' ? (ss.fn ? 'Forenoon only' : 'Afternoon only') : st === 'PRESENT' ? 'Present' : 'Absent'; };

export const markAttendance = asyncHandler(async (req, res) => {
  const { type, date, classId, records } = req.body || {};
  if (!['STUDENT', 'STAFF'].includes(type) || !date || !Array.isArray(records) || !records.length) throw new HttpError(400, 'type, date and records are required.');
  const branchId = scopeBranch(req); if (!branchId) throw new HttpError(400, 'branchId is required.');
  if (type === 'STUDENT' && !classId) throw new HttpError(400, 'classId is required for student attendance.');
  if (type === 'STAFF' && staffLocked(date)) throw new HttpError(403, `Staff attendance older than ${STAFF_LOCK_DAYS} days is locked and cannot be changed.`);
  if (type === 'STUDENT' && req.user.role === 'TEACHER') {
    const classIds = await teacherClassIds(req);
    if (classIds !== null && !classIds.some((id) => String(id) === String(classId))) throw new HttpError(403, 'This class is not assigned to you.');
  }
  const key = { schoolId: req.user.schoolId, branchId, type, date: day(date), classId: classId || null };
  const existing = await Attendance.findOne(key).lean();
  const incoming = records.map(normalizeRecord);
  // Staff sheets can be saved one category at a time: keep the saved marks of everyone not on this save.
  const sent = new Set(incoming.map((r) => String(r.personId)));
  const merged = type === 'STAFF' ? [...(existing?.records || []).filter((r) => !sent.has(String(r.personId))), ...incoming] : incoming;
  const before = new Map((existing?.records || []).map((r) => [String(r.personId), r]));
  const changed = incoming.filter((r) => sessionText(before.get(String(r.personId))) !== sessionText(r));
  const PersonModel = type === 'STUDENT' ? Student : Teacher;
  const names = new Map((await PersonModel.find({ schoolId: req.user.schoolId, _id: { $in: changed.map((r) => r.personId) } }).select('name').lean()).map((p) => [String(p._id), p.name]));
  const set = { records: merged, updatedBy: req.user._id };
  if (!existing || changed.length) {
    const entry = { at: new Date(), byId: req.user._id, byName: req.user.name || '', action: existing ? 'UPDATED' : 'CREATED',
      changes: existing ? changed.map((r) => ({ personId: r.personId, name: names.get(String(r.personId)) || '', from: sessionText(before.get(String(r.personId))), to: sessionText(r) })) : [] };
    set.history = [...(existing?.history || []), entry].slice(-50);
  }
  if (!existing) set.createdBy = req.user._id;
  const doc = await Attendance.findOneAndUpdate(key, { $set: set }, { upsert: true, new: true, setDefaultsOnInsert: true });
  res.json({ success: true, data: { attendance: doc } });
});
// GET /school/attendance?type=STUDENT&date=2026-12-10&classId=...   (STAFF: &branchId=... for the school admin, &staffCategory=TEACHER|OFFICE_STAFF)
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
    if (req.user.role === 'TEACHER') {
      const classIds = await teacherClassIds(req);
      if (classIds !== null && !classIds.some((id) => String(id) === String(classId))) throw new HttpError(403, 'This class is not assigned to you.');
    }
    branchId = cls.branchId;
    people = (await Student.find({ schoolId, branchId, classId, status: 'ACTIVE' }).sort({ name: 1 }).select('name admissionNo').lean()).map((p) => ({ personId: p._id, name: p.name, idNo: p.admissionNo }));
  } else {
    branchId = isSchoolAdminRole(req.user) ? req.query.branchId : req.user.branchId;
    if (!mongoose.isValidObjectId(branchId) || !(await Branch.exists({ _id: branchId, schoolId }))) throw new HttpError(400, 'A valid branch is required for staff attendance.');
    // Relieved staff are left out of the sheet
    people = (await Teacher.find({ schoolId, branchId, employmentStatus: { $ne: 'RELIEVED' }, ...staffCategoryFilter(req.query.staffCategory) }).sort({ name: 1 }).select('name staffId staffCategory').lean())
      .map((p) => ({ personId: p._id, name: p.name, idNo: p.staffId, staffCategory: p.staffCategory || 'TEACHER' }));
  }
  const doc = await Attendance.findOne({ schoolId, branchId, type, date: day(date), classId: type === 'STUDENT' ? classId : null }).lean();
  const saved = new Map((doc?.records || []).map((r) => [String(r.personId), r]));
  const marked = type === 'STAFF' ? !!doc && people.some((p) => saved.has(String(p.personId))) : !!doc;
  res.json({ success: true, data: { date, type, classId: type === 'STUDENT' ? classId : null, branchId, marked,
    locked: type === 'STAFF' && staffLocked(date), lockDays: STAFF_LOCK_DAYS,
    createdAt: doc?.createdAt || null, updatedAt: doc?.updatedAt || null, history: [...(doc?.history || [])].reverse(),
    people: people.map((p) => { const rec = saved.get(String(p.personId)); const ss = rec ? sessionsOf(rec) : null; return { ...p, forenoon: ss ? (ss.fn ? 'PRESENT' : 'ABSENT') : null, afternoon: ss ? (ss.an ? 'PRESENT' : 'ABSENT') : null, status: ss ? statusOf(ss) : null, remark: rec?.remark || '' }; }) } });
});
async function summaryData(req) {
  const { from, to, type = 'STUDENT' } = req.query;
  const match = { ...branchFilter(req), type, date: { $gte: day(from || '1970-01-01'), $lte: day(to || Date.now()) } };
  if (req.query.classId) { if (!mongoose.isValidObjectId(req.query.classId)) throw new HttpError(400, 'Invalid classId.'); match.classId = new mongoose.Types.ObjectId(req.query.classId); }
  const docs = await Attendance.find(match).select('records createdBy date').lean();
  const takerIds = [...new Set(docs.map((d) => d.createdBy).filter(Boolean).map(String))];
  const takers = await User.find({ _id: { $in: takerIds }, schoolId: req.user.schoolId }).select('name role').lean();
  const takerById = new Map(takers.map((user) => [String(user._id), user.name]));
  const takenBy = takerIds.map((id) => ({ userId: id, name: takerById.get(id) || 'Teacher' }));
  const byPerson = {};   // per person: whole days present / absent / partial, sessions present, and % of all sessions (2 per day)
  for (const d of docs) for (const rec of d.records || []) {
    const ss = sessionsOf(rec), st = statusOf(ss), k = String(rec.personId);
    const v = (byPerson[k] ||= { PRESENT: 0, ABSENT: 0, PARTIAL: 0, FORENOON_PRESENT: 0, AFTERNOON_PRESENT: 0, total: 0 });
    v[st]++; v.total++; if (ss.fn) v.FORENOON_PRESENT++; if (ss.an) v.AFTERNOON_PRESENT++;
  }
  for (const v of Object.values(byPerson)) v.percentage = +(((v.FORENOON_PRESENT + v.AFTERNOON_PRESENT) / (2 * v.total)) * 100).toFixed(1);
  const personIds = Object.keys(byPerson);
  const people = type === 'STUDENT'
    ? (await Student.find({ schoolId: req.user.schoolId, _id: { $in: personIds } }).select('name admissionNo').sort({ name: 1 }).lean())
      .map(student => ({ personId: student._id, name: student.name, idNo: student.admissionNo }))
    : type === 'STAFF'
      ? (await Teacher.find({ schoolId: req.user.schoolId, _id: { $in: personIds }, ...staffCategoryFilter(req.query.staffCategory) }).select('name staffId staffCategory').sort({ name: 1 }).lean())
        .map(teacher => ({ personId: teacher._id, name: teacher.name, idNo: teacher.staffId, staffCategory: teacher.staffCategory || 'TEACHER' }))
      : [];
  return { summary: byPerson, takenBy, people };
}
export const attendanceSummary = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await summaryData(req) });
});
// GET /school/attendance/summary.xlsx — the same summary as an Excel file
export const attendanceSummaryXlsx = asyncHandler(async (req, res) => {
  const type = req.query.type === 'STAFF' ? 'STAFF' : 'STUDENT';
  const { from, to } = req.query;
  if (!from || !to || Number.isNaN(new Date(from).getTime()) || Number.isNaN(new Date(to).getTime())) throw new HttpError(400, 'Choose a valid date range.');
  if (type === 'STUDENT' && !mongoose.isValidObjectId(req.query.classId)) throw new HttpError(400, 'Choose a class before downloading the report.');
  const { summary, people } = await summaryData({ ...req, query: { ...req.query, type }, user: req.user });
  let title = 'Staff attendance';
  if (type === 'STUDENT') { const cls = await ClassRoom.findOne({ _id: req.query.classId, ...branchFilter(req) }).select('name section').lean(); if (!cls) throw new HttpError(404, 'Class not found.'); title = `${cls.name}${cls.section ? ' ' + cls.section : ''} attendance`; }
  const rows = [[type === 'STUDENT' ? 'Admission no' : 'Staff ID', 'Name', ...(type === 'STAFF' ? ['Category'] : []), 'Present days', 'Absent days', 'One session', 'Forenoon present', 'Afternoon present', 'Days marked', 'Attendance %']];
  for (const p of people) { const s = summary[String(p.personId)] || {}; rows.push([p.idNo || '', p.name || '', ...(type === 'STAFF' ? [p.staffCategory === 'OFFICE_STAFF' ? 'Office staff' : 'Teaching staff'] : []), s.PRESENT || 0, s.ABSENT || 0, s.PARTIAL || 0, s.FORENOON_PRESENT || 0, s.AFTERNOON_PRESENT || 0, s.total || 0, s.total ? s.percentage : '']); }
  rows.push([], [`${title}: ${String(from).slice(0, 10)} to ${String(to).slice(0, 10)}`]);
  const file = `${title.replace(/[^\w-]+/g, '-').toLowerCase()}-${String(from).slice(0, 10)}-to-${String(to).slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  res.send(xlsxBuffer(rows, 'Summary'));
});

export const attendanceSummaryPdf = asyncHandler(async (req, res) => {
  const { classId, from, to } = req.query;
  if (!mongoose.isValidObjectId(classId)) throw new HttpError(400, 'Choose a class before downloading the report.');
  if (!from || !to || Number.isNaN(new Date(from).getTime()) || Number.isNaN(new Date(to).getTime())) throw new HttpError(400, 'Choose a valid date range.');
  const start = day(from), end = day(to);
  if (end < start) throw new HttpError(400, 'The end date cannot be before the start date.');
  if (end.getTime() - start.getTime() > 366 * 864e5) throw new HttpError(400, 'Attendance PDF date ranges cannot exceed one year.');
  const cls = await ClassRoom.findOne({ _id: classId, ...branchFilter(req) }).select('name section branchId').lean();
  if (!cls) throw new HttpError(404, 'Class not found.');
  const sheets = await Attendance.find({
    schoolId: req.user.schoolId, branchId: cls.branchId, classId, type: 'STUDENT', date: { $gte: start, $lte: end },
  }).select('date records').lean();
  const recordedStudentIds = [...new Set(sheets.flatMap(sheet => (sheet.records || []).map(record => String(record.personId))))];
  const students = await Student.find({
    schoolId: req.user.schoolId,
    $or: [
      { branchId: cls.branchId, classId, status: 'ACTIVE' },
      ...(recordedStudentIds.length ? [{ _id: { $in: recordedStudentIds }, branchId: cls.branchId }] : []),
    ],
  }).sort({ name: 1 }).select('name admissionNo').lean();
  const totals = new Map();
  for (const sheet of sheets) for (const record of sheet.records || []) {
    const sessions = sessionsOf(record), status = statusOf(sessions), id = String(record.personId);
    const count = totals.get(id) || { PRESENT: 0, ABSENT: 0, PARTIAL: 0, FORENOON_PRESENT: 0, AFTERNOON_PRESENT: 0, total: 0 };
    count[status]++; count.total++;
    if (sessions.fn) count.FORENOON_PRESENT++;
    if (sessions.an) count.AFTERNOON_PRESENT++;
    totals.set(id, count);
  }
  const pdf = new Pdf();
  const className = `${cls.name}${cls.section ? ` ${cls.section}` : ''}`;
  const dateLabel = value => new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  // Layout (sheet 24 Dec #35): a shaded heading band with its own row, then data rows below it, so the heading never overlaps the first student.
  const COL = { present: 318, absent: 370, partial: 422, marked: 478, pct: 559 };
  const TOP = 146, ROW = 22, BOTTOM = 800;
  let y = TOP;
  const header = () => {
    pdf.text(36, 44, 'STUDENT ATTENDANCE SUMMARY', { size: 15, bold: true, color: [20, 71, 230] });
    pdf.text(36, 66, `Class: ${className}`, { size: 11, bold: true });
    pdf.text(36, 84, `Period: ${dateLabel(start)} to ${dateLabel(end)}`, { size: 10, color: [71, 85, 105] });
    pdf.rect(36, 104, 523, 24, { fill: [238, 243, 251] });
    pdf.text(44, 120, 'Student (admission no)', { size: 9, bold: true });
    pdf.text(COL.present, 120, 'Present', { size: 9, bold: true, align: 'center' });
    pdf.text(COL.absent, 120, 'Absent', { size: 9, bold: true, align: 'center' });
    pdf.text(COL.partial, 120, 'Partial', { size: 9, bold: true, align: 'center' });
    pdf.text(COL.marked, 120, 'Days', { size: 9, bold: true, align: 'center' });
    pdf.text(COL.pct - 6, 120, 'Attendance', { size: 9, bold: true, align: 'right' });
  };
  header();
  for (const student of students) {
    if (y > BOTTOM) { pdf.addPage(); header(); y = TOP; }
    const count = totals.get(String(student._id)) || { PRESENT: 0, ABSENT: 0, PARTIAL: 0, FORENOON_PRESENT: 0, AFTERNOON_PRESENT: 0, total: 0 };
    const percentage = count.total ? `${(((count.FORENOON_PRESENT + count.AFTERNOON_PRESENT) / (2 * count.total)) * 100).toFixed(1)}%` : '—';
    const label = `${student.name}${student.admissionNo ? ` (${student.admissionNo})` : ''}`;
    pdf.text(44, y, label.length > 48 ? label.slice(0, 47) + '…' : label, { size: 9 });
    pdf.text(COL.present, y, count.PRESENT, { size: 9, align: 'center' });
    pdf.text(COL.absent, y, count.ABSENT, { size: 9, align: 'center' });
    pdf.text(COL.partial, y, count.PARTIAL, { size: 9, align: 'center' });
    pdf.text(COL.marked, y, count.total, { size: 9, align: 'center' });
    pdf.text(COL.pct - 6, y, percentage, { size: 9, align: 'right' });
    pdf.line(36, y + 8, 559, y + 8, [235, 239, 245]);
    y += ROW;
  }
  const safeClass = className.replace(/[^a-z0-9-]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="student-attendance-${safeClass}-${from}-${to}.pdf"`);
  res.send(pdf.build());
});

// ---- Leave: approving a STUDENT/STAFF leave
export const decideLeave = asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  if (!['APPROVED', 'REJECTED'].includes(status)) throw new HttpError(400, 'status must be APPROVED or REJECTED.');
  const pending = await Leave.findOne({ _id: req.params.id, ...branchFilter(req), status: 'PENDING' });
  if (!pending) throw new HttpError(404, 'Pending leave not found.');
  let assignedClassIds = [];
  if (req.user.role === 'TEACHER') {
    if (pending.applicantType !== 'STUDENT' || !pending.classId) throw new HttpError(403, 'Teachers can decide student leave requests for their assigned classes only.');
    const [teacher, login] = await Promise.all([
      Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id').lean(),
      User.findById(req.user._id).select('classIds').lean(),
    ]);
    if (!teacher) throw new HttpError(403, 'Your teacher profile is not linked to this login.');
    const subjectClassIds = await Subject.distinct('classId', { schoolId: req.user.schoolId, teacherId: teacher._id });
    const classTeacherIds = await ClassRoom.find({ schoolId: req.user.schoolId, $or: [{ classTeacherId: teacher._id }, { _id: { $in: subjectClassIds } }] }).distinct('_id');
    assignedClassIds = [...new Set([...classTeacherIds, ...(login?.classIds || [])].map(String))];
    if (!assignedClassIds.some((id) => String(id) === String(pending.classId))) throw new HttpError(403, 'You can decide student leave only for your assigned classes.');
  }
  const leave = await Leave.findOneAndUpdate({ _id: pending._id, ...branchFilter(req), status: 'PENDING' }, { status, decidedBy: req.user._id }, { new: true });
  if (!leave) throw new HttpError(409, 'This leave request was already decided.');
  let recipientUserIds = [];
  if (leave.applicantType === 'STUDENT') {
    const student = await Student.findOne({ _id: leave.applicantId, schoolId: req.user.schoolId }).select('userId parentIds').lean();
    if (student) {
      const parents = await Parent.find({ _id: { $in: student.parentIds || [] }, schoolId: req.user.schoolId }).select('userId').lean();
      recipientUserIds.push(...parents.map((parent) => parent.userId), student.userId);
    }
    const schoolClass = await ClassRoom.findOne({ _id: leave.classId, schoolId: req.user.schoolId }).select('classTeacherId').lean();
    const subjectTeacherIds = schoolClass ? await Subject.distinct('teacherId', { schoolId: req.user.schoolId, classId: schoolClass._id }) : [];
    const teacherIds = [...new Set([schoolClass?.classTeacherId, ...subjectTeacherIds].filter(Boolean).map(String))];
    const teachers = teacherIds.length ? await Teacher.find({ _id: { $in: teacherIds }, schoolId: req.user.schoolId }).select('userId').lean() : [];
    recipientUserIds.push(...teachers.map((teacher) => teacher.userId));
    const assignedLogins = await User.find({ schoolId: req.user.schoolId, role: 'TEACHER', classIds: leave.classId, isActive: true }).select('_id').lean();
    recipientUserIds.push(...assignedLogins.map((user) => user._id));
    if (req.user.role === 'TEACHER') {
      const admins = await User.find({ schoolId: req.user.schoolId, role: 'SCHOOL_ADMIN', isActive: true }).select('_id').lean();
      recipientUserIds.push(...admins.map((admin) => admin._id));
    }
  } else {
    const teacher = await Teacher.findOne({ _id: leave.applicantId, schoolId: req.user.schoolId }).select('userId').lean();
    if (teacher?.userId) recipientUserIds.push(teacher.userId);
  }
  recipientUserIds = [...new Set(recipientUserIds.filter(Boolean).map(String))].filter((id) => id !== String(req.user._id));
  if (recipientUserIds.length) {
    const notification = await Notification.create({
      schoolId: leave.schoolId, branchId: leave.branchId, title: `Leave ${status.toLowerCase()}`,
      body: `${leave.leaveType === 'OD' ? 'OD' : leave.leaveType === 'PERMISSION' ? 'Permission' : 'Leave'} request for ${leave.applicantName || 'your account'} was ${status.toLowerCase()}.`,
      audience: 'TARGETED', recipientUserIds,
      fromDate: new Date(new Date().toISOString().slice(0, 10)), source: 'LEAVE_DECISION', createdBy: req.user._id,
    });
    await sendToUsers(recipientUserIds, {
      title: notification.title,
      body: notification.body,
      data: { url: '/school/leaves', notificationId: notification._id, source: 'LEAVE_DECISION' },
    });
  }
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
/**
 * Creates the student for an admission (Enroll button, or status changed to Enrolled on the edit form).
 * Rejected / not-approved applications never reach the Student module. Returns the new student.
 */
export async function studentFromAdmission(req, adm, { admissionNo, classId }) {
  if (!String(admissionNo || '').trim() || !classId) throw new HttpError(400, 'To enroll, enter the admission number and choose the class.');
  if (adm.studentId && await Student.exists({ _id: adm.studentId, schoolId: adm.schoolId })) throw new HttpError(409, 'This applicant is already enrolled as a student.');
  if (!mongoose.isValidObjectId(classId)) throw new HttpError(400, 'Choose a valid class.');
  const cls = await ClassRoom.findOne({ _id: classId, schoolId: req.user.schoolId, branchId: adm.branchId });
  if (!cls) throw new HttpError(404, 'Class not found in this branch.');
  const gradeKey = value => String(value || '').toLowerCase().replace(/\b(std|standard|grade|class)\b/g, '').replace(/(\d+)(st|nd|rd|th)\b/g, '$1').replace(/[^a-z0-9]/g, '');
  if (!adm.appliedClass || gradeKey(cls.name) !== gradeKey(adm.appliedClass)) throw new HttpError(400, 'The enrolled class must match the applicant’s applied class.');
  if (cls.capacity && (await Student.countDocuments({ classId, status: 'ACTIVE' })) >= cls.capacity) throw new HttpError(409, 'Class is full.');
  await validateRecord('students', Student, req, { admissionNo, classId }, null, adm.branchId); // admission number must be unique
  const student = await Student.create({ schoolId: adm.schoolId, branchId: adm.branchId, admissionNo: String(admissionNo).trim(), name: adm.applicantName, dob: adm.dob, classId,
    photoUrl: adm.photoUrl, parentName: adm.parentName, parentOccupation: adm.parentOccupation, guardianName: adm.guardianName, parentPhone: adm.phone, status: 'ACTIVE', createdBy: req.user._id });
  await syncStudentParent(student);
  return student;
}
export const enrollAdmission = asyncHandler(async (req, res) => {
  const { admissionNo, classId } = req.body || {};
  if (!admissionNo || !classId) throw new HttpError(400, 'admissionNo and classId are required.');
  const adm = await Admission.findOne({ _id: req.params.id, ...branchFilter(req) });
  if (!adm) throw new HttpError(404, 'Admission not found.');
  if (adm.status !== 'APPROVED') throw new HttpError(409, 'Only APPROVED admissions can be enrolled.');
  const student = await studentFromAdmission(req, adm, { admissionNo, classId });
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
  if (!exam.published && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Results are not published yet.');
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
  const classIds = [...new Set((fs.classIds || (fs.classId ? [fs.classId] : [])).map(String))];
  const students = await Student.find({ schoolId: fs.schoolId, branchId: fs.branchId, status: 'ACTIVE', ...(classIds.length ? { classId: { $in: classIds } } : {}) }).select('_id classId').lean();
  if (!students.length) throw new HttpError(400, classIds.length ? 'There are no active students in the classes chosen for this fee structure.' : 'There are no active students in this branch yet.');
  const ops = [];
  for (const st of students) for (const c of comps) {
    ops.push({ updateOne: { filter: { studentId: st._id, structureId: fs._id, title: c.title },
      update: { $setOnInsert: { schoolId: fs.schoolId, branchId: fs.branchId, classId: st.classId, amount: c.amount, dueDate: c.dueDate, createdBy: req.user._id } }, upsert: true } });
  }
  const r = await FeeInvoice.bulkWrite(ops);
  const created = r.upsertedCount || 0, existing = ops.length - created;
  const insertedIds = Object.values(r.upsertedIds || {}).map((item) => item?._id || item);
  if (insertedIds.length) await scheduleFeeDueNotifications(await FeeInvoice.find({ _id: { $in: insertedIds } }).lean(), req.user._id, { announce: true });
  res.json({ success: true, message: created ? `${created} invoice(s) created for ${students.length} student(s)${existing ? `; ${existing} already existed` : ''}.` : `Nothing new to create: all ${existing} invoice(s) already exist.`, data: { created, existing, students: students.length } });
});

// GET /school/fee-invoices/:id/pdf — downloadable invoice with the payment history.
export const invoicePdf = asyncHandler(async (req, res) => {
  const inv = await FeeInvoice.findOne({ _id: req.params.id, schoolId: req.user.schoolId }).lean();
  if (!inv) throw new HttpError(404, 'Invoice not found.');
  if (['PARENT', 'STUDENT'].includes(req.user.role)) {
    const family = await loadFamily(req);
    if (!family.students.some((st) => String(st._id) === String(inv.studentId))) throw new HttpError(404, 'Invoice not found.');
  } else if (!isSchoolAdminRole(req.user) && String(inv.branchId) !== String(req.user.branchId)) throw new HttpError(404, 'Invoice not found.');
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
  inv.payments.push({ amount, mode, ref, receiptNo, approvalStatus: 'APPROVED', reportedBy: req.user._id, approvedBy: req.user._id, approvedAt: new Date() }); inv.paid += amount;
  inv.status = inv.paid >= inv.amount - inv.discount ? 'PAID' : 'PARTIAL';
  await inv.save();
  await scheduleFeeDueNotifications([inv.toObject()], req.user._id);
  res.json({ success: true, data: { invoice: inv, receiptNo } });
});
export const reportInvoicePayment = asyncHandler(async (req, res) => {
  const { amount, mode = 'ONLINE', ref } = req.body || {};
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) throw new HttpError(400, 'Enter a positive payment amount.');
  if (!['CASH', 'UPI', 'CARD', 'ONLINE'].includes(mode)) throw new HttpError(400, 'Choose a valid payment mode.');
  const inv = await FeeInvoice.findOne({ _id: req.params.id, schoolId: req.user.schoolId });
  if (!inv) throw new HttpError(404, 'Invoice not found.');
  const family = await loadFamily(req);
  if (!family.students.some((student) => String(student._id) === String(inv.studentId))) throw new HttpError(404, 'Invoice not found.');
  const due = Number(inv.amount) - Number(inv.discount || 0) - Number(inv.paid || 0);
  const pending = inv.payments.filter((payment) => payment.approvalStatus === 'PENDING').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  if (Number(amount) > due - pending) throw new HttpError(400, `Amount exceeds the unreported balance due (${Math.max(0, due - pending)}).`);
  inv.payments.push({ amount: Number(amount), mode, ref: String(ref || '').slice(0, 120), approvalStatus: 'PENDING', reportedBy: req.user._id, paidAt: new Date() });
  await inv.save();
  res.status(201).json({ success: true, message: 'Payment submitted for School Admin confirmation.', data: { payment: inv.payments[inv.payments.length - 1] } });
});

export const decideInvoicePayment = asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  if (!['APPROVED', 'REJECTED'].includes(status)) throw new HttpError(400, 'Choose APPROVED or REJECTED.');
  const invoice = await FeeInvoice.findOne({ _id: req.params.id, ...branchFilter(req) });
  if (!invoice) throw new HttpError(404, 'Invoice not found.');
  const payment = invoice.payments.id(req.params.paymentId);
  if (!payment || payment.approvalStatus !== 'PENDING') throw new HttpError(404, 'Pending payment report not found.');
  if (status === 'APPROVED') {
    const balance = Number(invoice.amount) - Number(invoice.discount || 0) - Number(invoice.paid || 0);
    if (Number(payment.amount) > balance) throw new HttpError(409, 'This payment is now greater than the remaining invoice balance.');
    invoice.paid += Number(payment.amount);
    invoice.status = invoice.paid >= invoice.amount - invoice.discount ? 'PAID' : 'PARTIAL';
    payment.approvedBy = req.user._id;
    payment.approvedAt = new Date();
  }
  payment.approvalStatus = status;
  await invoice.save();
  await scheduleFeeDueNotifications([invoice.toObject()], req.user._id);
  const student = await Student.findOne({ _id: invoice.studentId, schoolId: invoice.schoolId }).select('parentIds userId').lean();
  if (student) {
    const parents = await Parent.find({ _id: { $in: student.parentIds || [] }, schoolId: invoice.schoolId }).select('userId').lean();
    const recipientUserIds = [...parents.map((parent) => parent.userId), student.userId].filter(Boolean);
    if (recipientUserIds.length) await Notification.create({
      schoolId: invoice.schoolId, branchId: invoice.branchId, title: `Payment ${status.toLowerCase()}`,
      body: `Your payment of ₹${Number(payment.amount).toLocaleString('en-IN')} for ${invoice.title || 'a fee invoice'} was ${status.toLowerCase()}.`,
      audience: 'TARGETED', recipientUserIds, fromDate: day(new Date()), source: 'FEE_PAYMENT', invoiceIds: [invoice._id], createdBy: req.user._id,
    });
  }
  res.json({ success: true, message: `Payment ${status.toLowerCase()}.`, data: { invoice } });
});

export const createBulkInvoices = asyncHandler(async (req, res) => {
  const { classIds = [], studentIds = [], title, amount, discount = 0, dueDate } = req.body || {};
  const validIds = (ids) => Array.isArray(ids) && ids.length > 0 && ids.every((id) => mongoose.isValidObjectId(id));
  if (!validIds(classIds) || !validIds(studentIds)) throw new HttpError(400, 'Choose one or more valid classes and students.');
  if (!String(title || '').trim()) throw new HttpError(400, 'Invoice title is required.');
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) throw new HttpError(400, 'Amount must be greater than zero.');
  if (!Number.isFinite(Number(discount)) || Number(discount) < 0 || Number(discount) > Number(amount)) throw new HttpError(400, 'Discount must be between zero and the invoice amount.');
  const parsedDueDate = dueDate ? new Date(dueDate) : null;
  if (parsedDueDate && Number.isNaN(parsedDueDate.getTime())) throw new HttpError(400, 'Choose a valid invoice due date.');
  const classes = await ClassRoom.find({ _id: { $in: classIds }, schoolId: req.user.schoolId, ...branchFilter(req) }).select('_id').lean();
  if (classes.length !== new Set(classIds.map(String)).size) throw new HttpError(404, 'One or more selected classes are outside your school or branch.');
  const students = await Student.find({ _id: { $in: studentIds }, schoolId: req.user.schoolId, classId: { $in: classes.map((item) => item._id) }, status: 'ACTIVE', ...branchFilter(req) }).select('_id classId branchId').lean();
  if (students.length !== new Set(studentIds.map(String)).size) throw new HttpError(400, 'Every selected student must be active and belong to one of the selected classes.');
  const normalizedTitle = String(title).trim().slice(0, 120);
  const ops = students.map((student) => ({ updateOne: {
    filter: { studentId: student._id, category: 'FEES', title: normalizedTitle, dueDate: parsedDueDate },
    update: { $setOnInsert: { schoolId: req.user.schoolId, branchId: student.branchId, classId: student.classId, amount: Number(amount), discount: Number(discount), ...(parsedDueDate ? { dueDate: parsedDueDate } : {}), category: 'FEES', createdBy: req.user._id } },
    upsert: true,
  } }));
  const result = await FeeInvoice.bulkWrite(ops);
  const insertedIds = Object.values(result.upsertedIds || {}).map((item) => item?._id || item);
  if (insertedIds.length) await scheduleFeeDueNotifications(await FeeInvoice.find({ _id: { $in: insertedIds } }).lean(), req.user._id, { announce: true });
  const created = result.upsertedCount || 0;
  res.status(201).json({ success: true, message: created ? `${created} invoice(s) created for ${students.length} student(s)${students.length > created ? `; ${students.length - created} already existed` : ''}.` : `Nothing new to create: all ${students.length} invoice(s) already exist.`, data: { created, existing: students.length - created, students: students.length } });
});
export const feeDues = asyncHandler(async (req, res) => {
  const rows = await FeeInvoice.aggregate([{ $match: { ...branchFilter(req), status: { $ne: 'PAID' } } },
    { $group: { _id: '$studentId', due: { $sum: { $subtract: [{ $subtract: ['$amount', '$discount'] }, '$paid'] } }, invoices: { $sum: 1 } } }, { $sort: { due: -1 } }]);
  res.json({ success: true, data: { items: rows } });
});

// ---- Payroll: net = basic + allowances - deductions - LOP (from staff attendance)
// Net pay = basic - (basic / days in month x LOP days) + allowances - deductions
const daysInMonth = (month) => { const from = new Date(`${month}-01T00:00:00Z`), to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1); return Math.round((to - from) / 86400000); };
export const payrollNet = ({ basic = 0, monthDays, month, lopDays = 0, allowances = 0, deductions = 0 }) => {
  const days = monthDays || daysInMonth(month);
  return Math.max(0, Math.round(basic - (basic / days) * lopDays + (allowances || 0) - (deductions || 0)));
};

// Loss of pay for a month, from STAFF attendance: every ABSENT session (forenoon / afternoon) is half a day.
// Days covered by an APPROVED staff leave are excused. Days that were never marked are not counted.
export const runPayroll = asyncHandler(async (req, res) => {
  const { month, branchId = req.user.branchId } = req.body || {}; // "2026-12"
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new HttpError(400, 'Choose a valid month.');
  const from = new Date(`${month}-01T00:00:00Z`), to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1);
  const monthDays = daysInMonth(month), schoolId = req.user.schoolId, scope = branchId ? { branchId } : {};
  const teachers = await Teacher.find({ schoolId, ...scope, employmentStatus: { $ne: 'RELIEVED' } }).lean();
  if (!teachers.length) throw new HttpError(400, 'There are no staff members to run payroll for.');
  const sheets = await Attendance.find({ schoolId, type: 'STAFF', date: { $gte: from, $lt: to }, ...scope }).select('date records').lean();
  const leaves = await Leave.find({ schoolId, applicantType: 'STAFF', status: 'APPROVED', fromDate: { $lt: to }, toDate: { $gte: from } }).select('applicantId fromDate toDate').lean();
  const excused = new Map();   // teacherId -> Set('YYYY-MM-DD')
  for (const l of leaves) {
    const set = excused.get(String(l.applicantId)) || new Set(); excused.set(String(l.applicantId), set);
    for (let d = new Date(Math.max(+new Date(l.fromDate), +from)); d < to && d <= new Date(l.toDate); d = new Date(+d + 86400000)) set.add(d.toISOString().slice(0, 10));
  }
  let drafted = 0, skipped = 0;
  for (const t of teachers) {
    let lopSessions = 0;
    for (const sheet of sheets) {
      const rec = (sheet.records || []).find((r) => String(r.personId) === String(t._id));
      if (!rec || excused.get(String(t._id))?.has(new Date(sheet.date).toISOString().slice(0, 10))) continue;
      const ss = sessionsOf(rec); lopSessions += (ss.fn ? 0 : 1) + (ss.an ? 0 : 1);
    }
    const lopDays = lopSessions / 2;
    const row = await Payroll.findOne({ schoolId, teacherId: t._id, month });
    if (row?.status === 'PAID') { skipped++; continue; }   // never rewrite a paid month
    const basic = t.basicSalary || 0;
    const allowances = row?.allowances ?? t.salaryAllowances ?? 0;
    const deductions = row?.deductions ?? t.salaryDeductions ?? 0;
    const data = { teacherName: t.name, staffId: t.staffId, basic, allowances, deductions, lopDays, monthDays, branchId: t.branchId };
    data.net = payrollNet({ ...data, month });
    await Payroll.updateOne({ schoolId, teacherId: t._id, month }, { $set: data, $setOnInsert: { status: 'DRAFT', createdBy: req.user._id } }, { upsert: true });
    drafted++;
  }
  res.json({ success: true, message: `Payroll drafted for ${drafted} staff${skipped ? `; ${skipped} already paid, left unchanged` : ''}.`, data: { drafted, skipped } });
});

// Keep net pay in step when allowances, deductions or LOP days are edited by hand.
export async function payrollBeforeUpdate(req, patch, existing) {
  if (existing.status === 'PAID' && Object.keys(patch).some((k) => k !== 'status')) throw new HttpError(409, 'This payroll is already PAID and cannot be changed.');
  for (const k of ['allowances', 'deductions', 'lopDays']) if (patch[k] !== undefined && !(Number(patch[k]) >= 0)) throw new HttpError(400, `${k} must be zero or more.`);
  const merged = { ...existing, ...patch };
  if (patch.allowances !== undefined || patch.deductions !== undefined || patch.lopDays !== undefined) patch.net = payrollNet({ ...merged, allowances: Number(merged.allowances) || 0, deductions: Number(merged.deductions) || 0, lopDays: Number(merged.lopDays) || 0 });
  return patch;
}

// POST /transport-routes/:id/invoices { month: "2026-12" } -> a fee invoice for every active student on the route.
// They live in the normal Fee invoices list (category TRANSPORT), so they are paid and downloaded like any other invoice.
export const generateTransportInvoices = asyncHandler(async (req, res) => {
  const { month, term } = req.body || {};
  const route = await TransportRoute.findOne({ _id: req.params.id, ...branchFilter(req) }).lean();
  if (!route) throw new HttpError(404, 'Route not found.');
  const billingType = route.billingType || 'MONTHLY';
  if (req.body?.billingType && req.body.billingType !== billingType) throw new HttpError(400, 'Billing cycle does not match this transport route.');
  if (billingType === 'MONTHLY' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new HttpError(400, 'Choose the month to bill.');
  if (billingType === 'TERM' && !['TERM_1', 'TERM_2', 'TERM_3'].includes(term)) throw new HttpError(400, 'Choose a valid term to bill.');
  const fee = billingType === 'TERM' ? route.termFee : route.monthlyFee;
  if (!(fee > 0)) throw new HttpError(400, `Set a ${billingType === 'TERM' ? 'term' : 'monthly'} fee on this route first.`);
  // Transport fee is separate from using the bus: a student can ride free (transportFeeApplicable = false) or pay their own amount
  // (transportFeeAmount, e.g. by distance). Suspended / not-required students are not billed.
  const riders = await Student.find({ schoolId: req.user.schoolId, transportRouteId: route._id, status: 'ACTIVE', transportRequired: { $ne: false }, transportStatus: { $ne: 'SUSPENDED' } })
    .select('_id classId branchId transportFeeApplicable transportFeeAmount').lean();
  if (!riders.length) throw new HttpError(400, 'No active students are assigned to this route. Choose the route on the student\'s record first.');
  const students = riders.filter((s) => s.transportFeeApplicable !== false);
  const freeRiders = riders.length - students.length;
  if (!students.length) throw new HttpError(400, `All ${riders.length} student(s) on this route ride without a transport fee. Nothing to bill.`);
  const label = billingType === 'TERM' ? term.replace('_', ' ') : new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const title = `Transport fee - ${route.name} (${label})`;
  const dueDate = billingType === 'MONTHLY' ? new Date(`${month}-10T00:00:00Z`) : undefined;
  const r = await FeeInvoice.bulkWrite(students.map((st) => ({ updateOne: { filter: { studentId: st._id, routeId: route._id, title },
    update: { $setOnInsert: { schoolId: req.user.schoolId, branchId: st.branchId, classId: st.classId, category: 'TRANSPORT', amount: st.transportFeeAmount > 0 ? st.transportFeeAmount : fee, ...(dueDate ? { dueDate } : {}), createdBy: req.user._id } }, upsert: true } })));
  const created = r.upsertedCount || 0;
  const insertedIds = Object.values(r.upsertedIds || {}).map((item) => item?._id || item);
  if (insertedIds.length) await scheduleFeeDueNotifications(await FeeInvoice.find({ _id: { $in: insertedIds } }).lean(), req.user._id, { announce: true });
  const freeNote = freeRiders ? ` ${freeRiders} student(s) ride without a transport fee and were skipped.` : '';
  res.json({ success: true, message: (created ? `${created} transport invoice(s) created for ${label}${students.length - created ? `; ${students.length - created} already existed` : ''}. Find them under Fee invoices.` : `Nothing new: all ${students.length} invoice(s) for ${label} already exist.`) + freeNote, data: { created, existing: students.length - created, students: students.length, freeRiders } });
});

// GET /inventory/low-stock — items at or below their minimum stock
export const lowStock = asyncHandler(async (req, res) => {
  const items = await InventoryItem.find({ ...branchFilter(req), $expr: { $lte: ['$quantity', '$minStock'] } }).select('name category quantity minStock unit').lean();
  const rows = items.map((i) => ({ ...i, shortBy: Math.max(0, (i.minStock || 0) - (i.quantity || 0)) })).sort((a, b) => (a.quantity - a.minStock) - (b.quantity - b.minStock));
  res.json({ success: true, data: { count: rows.length, items: rows } });
});

// ---- Multi-branch: enforce the plan's branch limit
export const createBranchWithLimit = asyncHandler(async (req, res) => {
  const { name, code, address = '', city = '', phone = '', incharge = '', parentBranchId } = req.body || {};
  if (!name || !code) throw new HttpError(400, 'name and code are required.');
  const max = req.tenant.subscription.maxBranches ?? Infinity;
  if (!req.tenant.modules.has('MULTI_BRANCH') && (await Branch.countDocuments({ schoolId: req.user.schoolId })) >= 1) throw new HttpError(403, 'Multi-branch is not in your plan.');
  if ((await Branch.countDocuments({ schoolId: req.user.schoolId })) >= max) throw new HttpError(403, 'Branch limit reached for your plan.');
  // A new branch is a sub-branch of the school's main branch (or of the main branch you pick). No separate school account is needed.
  const parent = parentBranchId ? await Branch.findOne({ _id: parentBranchId, schoolId: req.user.schoolId }) : await Branch.findOne({ schoolId: req.user.schoolId, isMain: true });
  if (!parent) throw new HttpError(404, 'Main branch not found.');
  if (parent.parentBranchId) throw new HttpError(400, 'A sub-branch can only be created under a main branch.');
  const branch = await Branch.create({ schoolId: req.user.schoolId, name, code, address, city, phone, incharge, parentBranchId: parent._id });
  res.status(201).json({ success: true, data: { branch } });
});
