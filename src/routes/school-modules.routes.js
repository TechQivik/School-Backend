import { Router } from 'express';
import mongoose from 'mongoose';
import { normalizeTime } from '../utils/normalize.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { loadTenant, requireModule } from '../middleware/tenant.middleware.js';
import { crudRouter, readFilter } from '../utils/crud.js';
import * as A from '../models/academic.models.js';
import * as O from '../models/ops.models.js';
import * as C from '../modules/operations.controller.js';
import * as U from '../modules/users.controller.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { loadFamily, ownsStudent } from '../utils/family.js';
import * as AI from '../ai/ai.controller.js';
import * as RP from '../controllers/reports.controller.js';
import * as ST from '../controllers/settings.controller.js';
import * as RL from '../controllers/roles.controller.js';
import * as TA from '../controllers/teacherAccess.controller.js';
import * as G from '../controllers/groups.controller.js';
import * as CE from '../controllers/certificate.controller.js';
import { effectiveMatrix, gate, registerDefaults } from '../utils/permissions.js';
import Module from '../models/Module.js';

const router = Router();
router.use(authenticate, loadTenant);
const T = ['SCHOOL_ADMIN', 'TEACHER'], ADMIN = ['SCHOOL_ADMIN'], ALL = ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'];

// Which modules this school's plan unlocks (used by the sidebar)
router.get('/tenant', async (req, res, next) => { try {
  const modules = [...req.tenant.modules];
  const rows = await Module.find({ key: { $in: modules }, isActive: true, isDeleted: false }).select('key name screens').lean();
  const moduleLabels = Object.fromEntries(rows.map(({ key, name }) => [key, name]));
  const moduleScreens = Object.fromEntries(rows.map(({ key, screens }) => [key, (screens || []).filter((screen) => screen.isActive)]));
  res.json({ success: true, data: { modules, moduleLabels, moduleScreens, endDate: req.tenant.subscription.endDate, permissions: await effectiveMatrix(req.user.role, req.user.schoolId, req.user._id) } });
} catch (e) { next(e); } });

// Users & roles
router.get('/users', authorize(...ADMIN), U.listSchoolUsers);
router.post('/users', authorize(...ADMIN), U.createSchoolUser);
router.patch('/users/:id/active', authorize(...ADMIN), U.setUserActive);
router.patch('/users/:id', authorize(...ADMIN), U.updateSchoolUser);
router.delete('/users/:id', authorize(...ADMIN), U.deleteSchoolUser);
// School settings, reports and role setup (School Admin)
router.get('/profile', authorize(...ADMIN), ST.readSchoolProfile);
router.patch('/profile', authorize(...ADMIN), ST.saveSchoolProfile);
// Modules that are not plain CRUD screens still need a row in User roles (and in /school/tenant permissions for the mobile app).
const SCH = ['SCHOOL_ADMIN'], STAFF = ['SCHOOL_ADMIN', 'TEACHER'], EVERYONE = ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'];
registerDefaults('STUDENT_ATTENDANCE', { readRoles: EVERYONE, createRoles: STAFF, editRoles: STAFF });
registerDefaults('STAFF_ATTENDANCE', { readRoles: STAFF, createRoles: SCH, editRoles: SCH });
registerDefaults('ONLINE_PAYMENT', { readRoles: ['SCHOOL_ADMIN', 'PARENT'], createRoles: ['SCHOOL_ADMIN', 'PARENT'], editRoles: SCH });
registerDefaults('CHAT', { readRoles: EVERYONE, createRoles: EVERYONE, editRoles: EVERYONE });
registerDefaults('ONLINE_ADMISSION', { readRoles: SCH, createRoles: SCH, editRoles: SCH });
registerDefaults('REPORTS', { readRoles: SCH, createRoles: [], editRoles: [] });
registerDefaults('WEBSITE', { readRoles: SCH, createRoles: SCH, editRoles: SCH });
registerDefaults('MULTI_BRANCH', { readRoles: SCH, createRoles: SCH, editRoles: SCH });
registerDefaults('AI_ASSISTANT', { readRoles: EVERYONE, createRoles: EVERYONE, editRoles: [] });

router.get('/dashboard', authorize(...ADMIN, 'TEACHER'), RP.schoolDashboard);
router.get('/reports/overview', authorize(...ADMIN), requireModule('REPORTS'), gate('view', ADMIN, 'REPORTS'), RP.schoolOverview);
router.get('/teacher-access', authorize(...ADMIN), TA.context);
router.post('/teacher-access/logins', authorize(...ADMIN), TA.createLogin);
router.get('/teacher-access/:userId', authorize(...ADMIN), TA.read);
router.put('/teacher-access/:userId', authorize(...ADMIN), TA.save);
router.post('/teacher-access/:userId/reset', authorize(...ADMIN), TA.reset);
router.get('/roles', authorize(...ADMIN), RL.listRoles);
router.put('/roles/:role/permissions', authorize(...ADMIN), RL.saveRolePermissions);
router.post('/roles/:role/reset', authorize(...ADMIN), RL.resetRolePermissions);
router.put('/users/:id/children', authorize(...ADMIN), U.setUserChildren);
// Parent / student: the children linked to this login (used by the app's "My children" card)
router.get('/my-children', authorize('PARENT', 'STUDENT'), U.myChildren);
router.post('/branches', authorize(...ADMIN), requireModule('MULTI_BRANCH'), gate('create', ADMIN, 'MULTI_BRANCH'), C.createBranchWithLimit);

// Custom-logic endpoints (must be registered before the generic /:id routes)
const attModule = (req) => ((req.body?.type || req.query?.type) === 'STAFF' ? 'STAFF_ATTENDANCE' : 'STUDENT_ATTENDANCE');
router.get('/attendance', authorize(...T), (req, res, next) => requireModule(attModule(req))(req, res, next), (req, res, next) => gate('view', T, attModule(req))(req, res, next), C.attendanceSheet);
router.post('/attendance/mark', authorize(...T), (req, res, next) => requireModule(attModule(req))(req, res, next), (req, res, next) => gate('create', T, attModule(req))(req, res, next), C.markAttendance);
router.get('/attendance/summary', authorize(...T), (req, res, next) => requireModule(attModule(req))(req, res, next), (req, res, next) => gate('view', T, attModule(req))(req, res, next), C.attendanceSummary);
router.patch('/leaves/:id/decision', authorize(...T), requireModule('LEAVE'), C.decideLeave);
router.post('/homework/:id/sign', authorize('PARENT', ...ADMIN), requireModule('HOMEWORK'), C.signHomework);
router.post('/admissions/:id/enroll', authorize(...ADMIN), requireModule('ADMISSIONS'), C.enrollAdmission);
router.post('/marks', authorize(...T), requireModule('EXAMS'), C.enterMarks);
router.get('/exams/:id/results', authorize(...ALL), requireModule('EXAMS'), C.examResults);
router.post('/exams/:id/publish', authorize(...ADMIN), requireModule('EXAMS'), C.publishExam);
router.post('/fee-structures/:id/generate', authorize(...ADMIN), requireModule('FEES'), C.generateInvoices);
router.get('/fee-invoices/:id/pdf', requireModule('FEES'), gate('view', ALL, 'FEES'), C.invoicePdf);
router.post('/fee-invoices/:id/pay', authorize(...ADMIN), requireModule('FEES'), C.recordPayment);
router.get('/fee-dues', authorize(...ADMIN), requireModule('FEES'), C.feeDues);
router.post('/payroll/run', authorize(...ADMIN), requireModule('PAYROLL'), C.runPayroll);

// AI features (plan module AI_ASSISTANT). Parents/students only ever get their own child's data.
const aiGate = [authorize(...ALL), requireModule('AI_ASSISTANT'), gate('create', ALL, 'AI_ASSISTANT')];
router.post('/ai/chat', ...aiGate, AI.chat);
router.post('/ai/homework-help', ...aiGate, AI.homeworkHelp);
router.post('/ai/translate', ...aiGate, AI.translate);
router.get('/ai/daily-summary', ...aiGate, AI.dailySummary);
router.post('/ai/quiz', ...aiGate, AI.quiz);
router.post('/ai/word-puzzle', ...aiGate, AI.wordPuzzle);
router.get('/ai/usage', ...aiGate, AI.usage);

// New leave requests always start as PENDING (status changes only through /leaves/:id/decision),
// and a parent may apply only for their own child.
async function leaveBeforeCreate(req, data) {
  data.status = 'PENDING';
  if (!['STUDENT', 'STAFF'].includes(data.applicantType)) throw new HttpError(400, 'Choose Student or Staff.');
  if (!mongoose.isValidObjectId(data.applicantId)) throw new HttpError(400, 'Choose the student / staff member.');
  if (data.fromDate && data.toDate && new Date(data.toDate) < new Date(data.fromDate)) throw new HttpError(400, 'The "To" date cannot be before the "From" date.');
  const schoolId = req.user.schoolId;
  let branchId;
  if (req.user.role === 'PARENT') {
    const family = await loadFamily(req);
    if (data.applicantType !== 'STUDENT' || !ownsStudent(family, data.applicantId)) {
      throw new HttpError(403, 'You can only apply for leave for your own child.');
    }
    branchId = family.students.find((st) => String(st._id) === String(data.applicantId)).branchId;
  }
  delete data.classId; delete data.academicYearId;
  if (data.applicantType === 'STUDENT') {
    const st = await A.Student.findOne({ _id: data.applicantId, schoolId }).lean();
    if (!st) throw new HttpError(404, 'Student not found.');
    if (st.status !== 'ACTIVE') throw new HttpError(400, 'This student is no longer active (TC issued / alumni), so leave cannot be applied.');
    if (req.user.role === 'TEACHER' && String(st.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This student belongs to another branch.');
    const cls = st.classId ? await A.ClassRoom.findOne({ _id: st.classId, schoolId }).select('academicYearId').lean() : null;
    Object.assign(data, { applicantName: st.name, classId: st.classId, academicYearId: cls?.academicYearId });
    branchId = branchId || st.branchId;
  } else {
    const t = await A.Teacher.findOne({ _id: data.applicantId, schoolId }).lean();
    if (!t) throw new HttpError(404, 'Staff member not found.');
    if (req.user.role === 'TEACHER' && String(t.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This staff member belongs to another branch.');
    const year = await A.AcademicYear.findOne({ schoolId, isCurrent: true }).select('_id').lean();
    Object.assign(data, { applicantName: t.name, academicYearId: year?._id });
    branchId = t.branchId;
  }
  return { data, branchId };
}

// Timetable: store times as HH:MM and make sure a period ends after it starts.
async function periodBeforeCreate(req, data) {
  for (const k of ['startTime', 'endTime']) {
    if (data[k] === undefined) continue;
    const t = normalizeTime(data[k]);
    if (t === null) throw new HttpError(400, `${k === 'startTime' ? 'Start' : 'End'} time is not a valid time.`);
    data[k] = t;
  }
  if (data.startTime && data.endTime && data.endTime <= data.startTime) throw new HttpError(400, 'End time must be after the start time.');
  return { data };
}

// ---- Class / admission group rule: a Group (Bio-Maths, Computer Science ...) exists only for 11th and 12th.
const isSenior = (n) => /^(grade|class|std|standard)?(11|12|xi|xii)(th)?$/.test(String(n || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
async function checkGroup(req, className, group) {
  if (!group) return;
  if (!isSenior(className)) throw new HttpError(400, 'A group can be chosen only for 11th and 12th standard.');
  if (!(await G.groupNames(req.user.schoolId)).includes(group)) throw new HttpError(400, 'Choose a group from the Group master.');
}
const classBeforeCreate = async (req, data) => { await checkGroup(req, data.name, data.group); if (!isSenior(data.name)) delete data.group; return { data }; };
const classBeforeUpdate = async (req, patch, existing) => {
  if ('name' in patch || 'group' in patch) {
    const name = patch.name ?? existing.name, group = 'group' in patch ? patch.group : existing.group;
    await checkGroup(req, name, group); if (!isSenior(name)) patch.group = '';
  }
  return patch;
};
const admissionBeforeCreate = async (req, data) => { await checkGroup(req, data.appliedClass, data.appliedGroup); if (!isSenior(data.appliedClass)) delete data.appliedGroup; return { data }; };
const admissionBeforeUpdate = async (req, patch, existing) => {
  if ('appliedClass' in patch || 'appliedGroup' in patch) {
    const cl = patch.appliedClass ?? existing.appliedClass, g = 'appliedGroup' in patch ? patch.appliedGroup : existing.appliedGroup;
    await checkGroup(req, cl, g); if (!isSenior(cl)) patch.appliedGroup = '';
  }
  return patch;
};

// ---- Exams: marks must make sense
function checkSchedule(data) {
  if (data.startDate && data.endDate && new Date(data.endDate) < new Date(data.startDate)) throw new HttpError(400, 'The exam end date cannot be before the start date.');
  for (const row of data.schedule || []) {
    if (row.maxMarks === undefined && row.passMarks === undefined) continue;
    if (!(Number(row.maxMarks) > 0)) throw new HttpError(400, 'Max marks must be greater than zero for every subject row.');
    if (row.passMarks !== undefined && row.passMarks !== '' && (!(Number(row.passMarks) >= 0) || Number(row.passMarks) > Number(row.maxMarks))) throw new HttpError(400, 'Min (pass) marks cannot be more than the max marks.');
  }
}
const examBeforeCreate = async (req, data) => { checkSchedule(data); return { data }; };
const examBeforeUpdate = async (req, patch, existing) => { checkSchedule({ ...existing, ...patch }); return patch; };

// ---- Fee invoices: only active students (not TC issued / alumni); remember the class for class-wise lists
async function invoiceBeforeCreate(req, data) {
  if (!mongoose.isValidObjectId(data.studentId)) throw new HttpError(400, 'Choose a student.');
  const st = await A.Student.findOne({ _id: data.studentId, schoolId: req.user.schoolId }).lean();
  if (!st) throw new HttpError(404, 'Student not found.');
  if (st.status !== 'ACTIVE') throw new HttpError(400, 'This student is no longer active (TC issued / alumni).');
  if (req.user.role !== 'SCHOOL_ADMIN' && String(st.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This student belongs to another branch.');
  if (!(Number(data.amount) > 0)) throw new HttpError(400, 'Amount must be greater than zero.');
  if (Number(data.discount) > Number(data.amount)) throw new HttpError(400, 'Discount cannot be more than the amount.');
  delete data.category; data.classId = st.classId;
  return { data, branchId: st.branchId };
}
// Older invoices were saved without a class: fill it in from the student the first time the list is opened.
const backfillInvoiceClass = asyncHandler(async (req, res, next) => {
  const schoolId = req.user.schoolId;
  if (!(await O.FeeInvoice.exists({ schoolId, classId: null }))) return next();
  const rows = await A.Student.aggregate([{ $match: { schoolId, classId: { $ne: null } } }, { $group: { _id: '$classId', ids: { $push: '$_id' } } }]);
  for (const r of rows) await O.FeeInvoice.updateMany({ schoolId, classId: null, studentId: { $in: r.ids } }, { $set: { classId: r._id } });
  return next();
});

// ---- Notifications: shown between From and To date (blank = always). The School Admin always sees everything.
const todayStart = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
async function notificationBeforeCreate(req, data) {
  if (data.audience === 'CLASS' && !data.classId) throw new HttpError(400, 'Choose the class for a class notification.');
  if (data.audience !== 'CLASS') delete data.classId;
  for (const k of ['fromDate', 'toDate']) if (data[k] === '' || data[k] === null) delete data[k];
  if (data.fromDate && data.toDate && new Date(data.toDate) < new Date(data.fromDate)) throw new HttpError(400, 'The "To" date cannot be before the "From" date.');
  return { data };
}
const notificationBeforeUpdate = async (req, patch, existing) => {
  for (const k of ['fromDate', 'toDate']) if (patch[k] === '') patch[k] = null;
  const m = { ...existing, ...patch };
  if (m.fromDate && m.toDate && new Date(m.toDate) < new Date(m.fromDate)) throw new HttpError(400, 'The "To" date cannot be before the "From" date.');
  return patch;
};
async function notificationReadExtra(req) {
  if (req.user.role === 'SCHOOL_ADMIN') return null;
  const now = new Date(), d0 = todayStart();
  return { $and: [{ $or: [{ fromDate: null }, { fromDate: { $lte: now } }] }, { $or: [{ toDate: null }, { toDate: { $gte: d0 } }] }, ...(req.user.role === 'TEACHER' ? [{ audience: { $in: ['ALL', 'TEACHERS', 'CLASS'] } }] : [])] };
}
router.patch('/notifications/:id/read', authorize(...ALL), requireModule('NOTIFICATIONS'), gate('view', ALL, 'NOTIFICATIONS'), asyncHandler(async (req, res) => {
  const extra = await notificationReadExtra(req);
  const filter = { $and: [{ _id: req.params.id }, await readFilter(req, 'notifications'), ...(extra ? [extra] : [])] };
  const item = await O.Notification.findOneAndUpdate(filter, { $addToSet: { readBy: req.user._id } }, { new: true }).select('_id readBy').lean();
  if (!item) throw new HttpError(404, 'Notification not found.');
  res.json({ success: true, data: { item } });
}));

// ---- Meetings: date + time, and a notification to the chosen audience
const whenText = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
async function meetingBeforeCreate(req, data) {
  if (!data.title) throw new HttpError(400, 'Title is required.');
  if (!data.scheduledAt || Number.isNaN(new Date(data.scheduledAt).getTime())) throw new HttpError(400, 'Choose the meeting date and time.');
  if (!['ALL', 'PARENTS', 'TEACHERS', 'STUDENTS'].includes(data.audience || 'ALL')) throw new HttpError(400, 'Choose who should be notified: Parents, Teachers, Students or All.');
  data.audience ||= 'ALL';
  return { data };
}
async function meetingAfterCreate(req, doc) {
  const n = await O.Notification.create({ schoolId: doc.schoolId, branchId: doc.branchId, title: `Meeting: ${doc.title}`, body: `${whenText(doc.scheduledAt)}${doc.link ? ` · ${doc.link}` : ''}`, audience: doc.audience, fromDate: todayStart(), toDate: doc.scheduledAt, source: 'MEETING', createdBy: req.user._id });
  await O.Meeting.updateOne({ _id: doc._id }, { $set: { notificationId: n._id } });
  doc.set('notificationId', n._id);
}
async function meetingBeforeUpdate(req, patch, existing) {
  const m = { ...existing, ...patch };
  if (!m.scheduledAt || Number.isNaN(new Date(m.scheduledAt).getTime())) throw new HttpError(400, 'Choose the meeting date and time.');
  if (existing.notificationId) await O.Notification.updateOne({ _id: existing.notificationId }, { $set: { title: `Meeting: ${m.title}`, body: `${whenText(m.scheduledAt)}${m.link ? ` · ${m.link}` : ''}`, audience: m.audience || 'ALL', toDate: m.scheduledAt } });
  return patch;
}

// ---- Extra curricular: remember the class of the student
async function extraBeforeCreate(req, data) {
  const st = mongoose.isValidObjectId(data.studentId) ? await A.Student.findOne({ _id: data.studentId, schoolId: req.user.schoolId }).lean() : null;
  if (!st) throw new HttpError(404, 'Student not found.');
  if (req.user.role !== 'SCHOOL_ADMIN' && String(st.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This student belongs to another branch.');
  data.classId = st.classId;
  return { data, branchId: st.branchId };
}

// ---- Groups, low stock, transport invoices and certificate files (must come before the generic CRUD routers)
router.get('/groups', authorize(...T), requireModule('STUDENTS'), gate('view', T, 'STUDENTS'), G.listGroups);
router.post('/groups', authorize(...ADMIN), requireModule('STUDENTS'), gate('create', ADMIN, 'STUDENTS'), G.createGroup);
router.patch('/groups/:id', authorize(...ADMIN), requireModule('STUDENTS'), gate('edit', ADMIN, 'STUDENTS'), G.updateGroup);
router.delete('/groups/:id', authorize(...ADMIN), requireModule('STUDENTS'), gate('delete', ADMIN, 'STUDENTS'), G.deleteGroup);
router.get('/inventory/low-stock', authorize(...T), requireModule('INVENTORY'), gate('view', T, 'INVENTORY'), C.lowStock);
router.post('/transport-routes/:id/invoices', authorize(...ADMIN), requireModule('TRANSPORT'), gate('edit', ADMIN, 'TRANSPORT'), C.generateTransportInvoices);
router.get('/fee-invoices', backfillInvoiceClass);
router.post('/certificates/bulk', authorize(...ADMIN), requireModule('CERTIFICATES'), gate('create', ADMIN, 'CERTIFICATES'), CE.bulkGenerate);
router.get('/certificates/bulk-pdf', authorize(...T), requireModule('CERTIFICATES'), gate('view', T, 'CERTIFICATES'), CE.bulkPdf);
router.get('/certificates/:id/pdf', authorize(...T), requireModule('CERTIFICATES'), gate('view', T, 'CERTIFICATES'), CE.certificatePdf);

// Generic tenant-scoped CRUD per module: [path, Model, moduleKey, {fields, writeRoles, readRoles}]
const f = (...x) => ['branchId', ...x];
const transportFeeForType = (data) => {
  const billingType = data.billingType || 'MONTHLY';
  if (!['MONTHLY', 'TERM'].includes(billingType)) throw new HttpError(400, 'Choose Monthly or Term billing.');
  const feeKey = billingType === 'TERM' ? 'termFee' : 'monthlyFee';
  const fee = Number(data[feeKey]);
  if (!Number.isFinite(fee) || fee < 0) throw new HttpError(400, `Enter a valid ${billingType === 'TERM' ? 'term' : 'monthly'} fee.`);
  return billingType;
};
const transportBeforeCreate = async (_req, data) => {
  const billingType = transportFeeForType(data);
  return { data: { ...data, billingType } };
};
const transportBeforeUpdate = async (_req, patch, existing) => {
  const merged = { ...existing, ...patch, billingType: patch.billingType || existing.billingType || 'MONTHLY' };
  transportFeeForType(merged);
  return { ...patch, billingType: merged.billingType };
};
const addTransportFeeSummaries = async (req, routes) => {
  if (!routes.length) return routes;
  const summaries = await O.FeeInvoice.aggregate([
    { $match: { ...branchFilter(req), routeId: { $in: routes.map(route => route._id) }, category: 'TRANSPORT' } },
    { $group: {
      _id: '$routeId',
      billed: { $sum: { $subtract: ['$amount', { $ifNull: ['$discount', 0] }] } },
      collected: { $sum: { $ifNull: ['$paid', 0] } },
      fullyPaid: { $sum: { $cond: [{ $eq: ['$status', 'PAID'] }, 1, 0] } },
      partial: { $sum: { $cond: [{ $eq: ['$status', 'PARTIAL'] }, 1, 0] } },
      unpaid: { $sum: { $cond: [{ $eq: ['$status', 'UNPAID'] }, 1, 0] } },
    } },
  ]);
  const byRoute = new Map(summaries.map(summary => [String(summary._id), {
    ...summary, balance: Math.max(0, summary.billed - summary.collected),
  }]));
  return routes.map(route => ({ ...route, feeSummary: byRoute.get(String(route._id)) || { billed: 0, collected: 0, balance: 0, fullyPaid: 0, partial: 0, unpaid: 0 } }));
};
const defs = [
  ['academic-years', A.AcademicYear, 'ACADEMIC_YEAR', f('name', 'startDate', 'endDate', 'isCurrent')],
  ['classes', A.ClassRoom, 'STUDENTS', f('name', 'section', 'board', 'academicYearId', 'classTeacherId', 'capacity', 'group'), { beforeCreate: classBeforeCreate, beforeUpdate: classBeforeUpdate }],
  ['subjects', A.Subject, 'STUDENTS', f('name', 'code', 'classId', 'teacherId', 'maxMarks')],
  ['students', A.Student, 'STUDENTS', f('admissionNo', 'name', 'dob', 'gender', 'classId', 'rollNo', 'parentIds', 'status', 'address', 'bloodGroup', 'photoUrl', 'transportRouteId'), { searchFields: ['name', 'admissionNo'] }],
  ['teachers', A.Teacher, 'TEACHERS', f('name', 'staffId', 'phone', 'email', 'qualification', 'joiningDate', 'basicSalary', 'userId'), { searchFields: ['name', 'staffId'] }],
  ['parents', A.Parent, 'PARENTS', f('name', 'phone', 'email', 'occupation', 'userId'), { searchFields: ['name', 'phone'] }],
  ['admissions', A.Admission, 'ADMISSIONS', f('applicantName', 'dob', 'appliedClass', 'appliedGroup', 'guardianName', 'phone', 'source', 'status'), { searchFields: ['applicantName', 'phone'], beforeCreate: admissionBeforeCreate, beforeUpdate: admissionBeforeUpdate }],
  ['homework', O.Homework, 'HOMEWORK', f('classId', 'subjectId', 'title', 'description', 'dueDate', 'attachments'), { writeRoles: T, readRoles: ALL, searchFields: ['title'] }],
  ['daily-activities', O.DailyActivity, 'DAILY_ACTIVITIES', f('classId', 'date', 'title', 'notes', 'mediaUrls'), { writeRoles: T, readRoles: ALL, searchFields: ['title'] }],
  ['leaves', O.Leave, 'LEAVE', f('applicantType', 'applicantId', 'fromDate', 'toDate', 'reason', 'classId', 'academicYearId'), { writeRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT'], updateRoles: T, readRoles: ALL, searchFields: ['reason'], beforeCreate: leaveBeforeCreate }],
  ['exams', O.Exam, 'EXAMS', f('name', 'classId', 'academicYearId', 'term', 'startDate', 'endDate', 'schedule'), { readRoles: ALL, beforeCreate: examBeforeCreate, beforeUpdate: examBeforeUpdate }],
  ['fee-structures', O.FeeStructure, 'FEES', f('name', 'classId', 'academicYearId', 'components')],
  ['fee-invoices', O.FeeInvoice, 'FEES', f('studentId', 'title', 'amount', 'discount', 'dueDate', 'classId', 'category'), {
    readRoles: ALL, searchFields: ['title'], beforeCreate: invoiceBeforeCreate,
    searchExtra: async (req, regex) => {
      const students = await A.Student.find({
        ...await readFilter(req, 'students'),
        $or: [{ name: { $regex: regex, $options: 'i' } }, { admissionNo: { $regex: regex, $options: 'i' } }],
      }).select('_id').lean();
      return students.length ? [{ studentId: { $in: students.map(student => student._id) } }] : [];
    },
  }],
  ['timetable', O.Period, 'TIMETABLE', f('classId', 'day', 'period', 'startTime', 'endTime', 'subjectId', 'teacherId'), { readRoles: ALL, searchFields: ['startTime'], beforeCreate: periodBeforeCreate }],
  ['transport-routes', O.TransportRoute, 'TRANSPORT', f('name', 'vehicleNo', 'driverName', 'driverPhone', 'stops', 'billingType', 'monthlyFee', 'termFee'), { readRoles: ALL, beforeCreate: transportBeforeCreate, beforeUpdate: transportBeforeUpdate, decorateItems: addTransportFeeSummaries }],
  ['payroll', O.Payroll, 'PAYROLL', f('allowances', 'deductions', 'lopDays', 'status'), { readRoles: ADMIN, searchFields: ['month', 'teacherName', 'staffId'], beforeUpdate: C.payrollBeforeUpdate }], // salaries: School Admin only
  ['inventory', O.InventoryItem, 'INVENTORY', f('name', 'category', 'quantity', 'minStock', 'unit'), { searchFields: ['name', 'category'] }],
  ['events', O.Event, 'EVENTS', f('name', 'date', 'description', 'gallery'), { readRoles: ALL }],
  ['certificates', O.Certificate, 'CERTIFICATES', f('studentId', 'type', 'serialNo', 'issuedOn', 'remark', 'data'), { searchFields: ['serialNo'], beforeCreate: CE.certificateBeforeCreate }],
  ['portfolio', O.Portfolio, 'PORTFOLIO', f('studentId', 'category', 'title', 'description', 'mediaUrls', 'date'), { writeRoles: T, readRoles: ALL, searchFields: ['title'] }],
  ['notifications', O.Notification, 'NOTIFICATIONS', f('title', 'body', 'audience', 'classId', 'fromDate', 'toDate'), { readRoles: ALL, searchFields: ['title'], beforeCreate: notificationBeforeCreate, beforeUpdate: notificationBeforeUpdate, readExtra: notificationReadExtra }],
  ['meetings', O.Meeting, 'MEETINGS', f('title', 'scheduledAt', 'link', 'audience'), { readRoles: ALL, searchFields: ['title'], beforeCreate: meetingBeforeCreate, afterCreate: meetingAfterCreate, beforeUpdate: meetingBeforeUpdate }],
  ['extra-curricular', O.ExtraCurricular, 'EXTRA_CURRICULAR', f('studentId', 'activity', 'category', 'level', 'position', 'achievement', 'date', 'remarks'), { writeRoles: T, readRoles: ALL, searchFields: ['activity', 'achievement', 'position'], beforeCreate: extraBeforeCreate }],
];
for (const [path, Model, moduleKey, fields, opts = {}] of defs) router.use(`/${path}`, crudRouter({ Model, moduleKey, path, fields, ...opts }));
export default router;
