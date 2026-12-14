import { Router } from 'express';
import mongoose from 'mongoose';
import { normalizeTime } from '../utils/normalize.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { loadTenant, requireModule } from '../middleware/tenant.middleware.js';
import { crudRouter } from '../utils/crud.js';
import * as A from '../models/academic.models.js';
import * as O from '../models/ops.models.js';
import * as C from '../modules/operations.controller.js';
import * as U from '../modules/users.controller.js';
import HttpError from '../utils/httpError.js';
import { loadFamily, ownsStudent } from '../utils/family.js';
import * as AI from '../ai/ai.controller.js';
import * as G from '../games/games.controller.js';
import * as E from '../modules/exams.controller.js';
import * as RC from '../modules/reportcard.controller.js';
import * as QB from '../modules/questionbank.controller.js';
import * as RP from '../controllers/reports.controller.js';
import * as ST from '../controllers/settings.controller.js';
import * as RL from '../controllers/roles.controller.js';
import * as TA from '../controllers/teacherAccess.controller.js';
import { effectiveMatrix, gate, registerDefaults } from '../utils/permissions.js';

const router = Router();
router.use(authenticate, loadTenant);
const T = ['SCHOOL_ADMIN', 'TEACHER'], ADMIN = ['SCHOOL_ADMIN'], ALL = ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'];

// Which modules this school's plan unlocks (used by the sidebar)
router.get('/tenant', async (req, res, next) => { try { res.json({ success: true, data: { modules: [...req.tenant.modules], endDate: req.tenant.subscription.endDate, permissions: await effectiveMatrix(req.user.role, req.user.schoolId, req.user._id) } }); } catch (e) { next(e); } });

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
registerDefaults('MARKS', { readRoles: STAFF, createRoles: STAFF, editRoles: STAFF });
registerDefaults('QUESTION_PAPERS', { readRoles: STAFF, createRoles: STAFF, editRoles: STAFF, deleteRoles: STAFF });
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
// Exams: marks entry, results, report cards (teachers need Exams "edit" to enter marks)
const ex = (action, roles, key = 'EXAMS') => [authorize(...roles), requireModule('EXAMS'), gate(action, roles, key)];
const mk = (action) => ex(action, T, 'MARKS'), qp = (action) => ex(action, T, 'QUESTION_PAPERS');
router.post('/marks', ...mk('edit'), E.enterMarks);
router.get('/exams/:id/marks-sheet', ...mk('view'), E.marksSheet);
router.get('/exams/:id/results', ...ex('view', ALL), E.examResults);
router.get('/my-results', ...ex('view', ['PARENT', 'STUDENT']), E.myResults);
router.post('/exams/:id/publish', ...ex('edit', ADMIN), E.publishExam);
router.post('/exams/:id/unpublish', ...ex('edit', ADMIN), E.unpublishExam);
router.get('/exams/:id/remarks', ...mk('view'), E.getRemarks);
router.put('/exams/:id/remarks', ...mk('edit'), E.saveRemarks);
router.post('/exams/:id/remarks/ai', ...mk('edit'), requireModule('AI_ASSISTANT'), E.aiRemarks);
router.get('/exams/:id/report-card/:studentId', ...ex('view', ALL), E.reportCard);
router.get('/exams/:id/report-cards', ...ex('view', T), E.reportCard);
// Report card design (logo, colours, layout) – AI suggests it from the logo the first time
router.get('/report-card/design', ...ex('view', T), RC.getDesign);
router.put('/report-card/design', ...ex('edit', ADMIN), RC.saveDesign);
router.post('/report-card/design/suggest', ...ex('edit', ADMIN), RC.suggestDesign);
router.post('/report-card/preview', ...ex('view', T), RC.previewDesign);
// AI question papers from textbook chapters
router.get('/question-bank/chapters', ...qp('view'), QB.listChapters);
router.post('/question-bank/chapters', ...qp('create'), QB.addChapter);
router.delete('/question-bank/chapters/:id', ...qp('delete'), QB.deleteChapter);
router.post('/question-bank/generate', ...qp('create'), requireModule('AI_ASSISTANT'), QB.generateQuestions);
router.get('/question-papers', ...qp('view'), QB.listPapers);
router.post('/question-papers', ...qp('create'), QB.savePaper);
router.get('/question-papers/:id', ...qp('view'), QB.getPaper);
router.put('/question-papers/:id', ...qp('edit'), QB.savePaper);
router.delete('/question-papers/:id', ...qp('delete'), QB.deletePaper);
router.get('/question-papers/:id/pdf', ...qp('view'), QB.paperPdf);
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
router.get('/ai/weekly-report', ...aiGate, AI.weeklyReport);
router.post('/ai/teacher-tool', ...aiGate, AI.teacherTool);
router.get('/ai/school-brief', ...aiGate, AI.schoolBrief);
router.post('/ai/parent-tool', ...aiGate, AI.parentTool);
// Play & Learn class leaderboard (works for the offline games too, so no AI module needed)
router.post('/games/score', authorize(...ALL), G.saveScore);
router.get('/games/leaderboard', authorize(...ALL), G.leaderboard);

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

// Generic tenant-scoped CRUD per module: [path, Model, moduleKey, {fields, writeRoles, readRoles}]
const f = (...x) => ['branchId', ...x];
const defs = [
  ['academic-years', A.AcademicYear, 'ACADEMIC_YEAR', f('name', 'startDate', 'endDate', 'isCurrent')],
  ['classes', A.ClassRoom, 'CLASSES', f('name', 'section', 'board', 'academicYearId', 'classTeacherId', 'capacity')],
  ['subjects', A.Subject, 'STUDENTS', f('name', 'code', 'classId', 'teacherId', 'maxMarks')],
  ['students', A.Student, 'STUDENTS', f('admissionNo', 'name', 'dob', 'gender', 'classId', 'rollNo', 'parentIds', 'status', 'address', 'bloodGroup', 'photoUrl', 'transportRouteId'), { searchFields: ['name', 'admissionNo'] }],
  ['teachers', A.Teacher, 'TEACHERS', f('name', 'staffId', 'phone', 'email', 'qualification', 'joiningDate', 'basicSalary', 'userId'), { searchFields: ['name', 'staffId'] }],
  ['parents', A.Parent, 'PARENTS', f('name', 'phone', 'email', 'occupation', 'userId'), { searchFields: ['name', 'phone'] }],
  ['admissions', A.Admission, 'ADMISSIONS', f('applicantName', 'dob', 'appliedClass', 'guardianName', 'phone', 'source', 'status'), { searchFields: ['applicantName', 'phone'] }],
  ['homework', O.Homework, 'HOMEWORK', f('classId', 'subjectId', 'title', 'description', 'dueDate', 'attachments'), { writeRoles: T, readRoles: ALL, searchFields: ['title'] }],
  ['daily-activities', O.DailyActivity, 'DAILY_ACTIVITIES', f('classId', 'date', 'title', 'notes', 'mediaUrls'), { writeRoles: T, readRoles: ALL, searchFields: ['title'] }],
  ['leaves', O.Leave, 'LEAVE', f('applicantType', 'applicantId', 'fromDate', 'toDate', 'reason', 'classId', 'academicYearId'), { writeRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT'], updateRoles: T, readRoles: ALL, searchFields: ['reason'], beforeCreate: leaveBeforeCreate }],
  ['exams', O.Exam, 'EXAMS', f('name', 'classId', 'academicYearId', 'term', 'startDate', 'endDate', 'schedule'), { readRoles: ALL }],
  ['fee-structures', O.FeeStructure, 'FEES', f('name', 'classId', 'academicYearId', 'components')],
  ['fee-invoices', O.FeeInvoice, 'FEES', f('studentId', 'title', 'amount', 'discount', 'dueDate'), { readRoles: ALL, searchFields: ['title'] }],
  ['timetable', O.Period, 'TIMETABLE', f('classId', 'day', 'period', 'startTime', 'endTime', 'subjectId', 'teacherId'), { readRoles: ALL, searchFields: ['startTime'], beforeCreate: periodBeforeCreate }],
  ['transport-routes', O.TransportRoute, 'TRANSPORT', f('name', 'vehicleNo', 'driverName', 'driverPhone', 'stops', 'monthlyFee'), { readRoles: ALL }],
  ['payroll', O.Payroll, 'PAYROLL', f('allowances', 'deductions', 'status'), { readRoles: ADMIN, searchFields: ['month'] }], // salaries: School Admin only
  ['inventory', O.InventoryItem, 'INVENTORY', f('name', 'category', 'quantity', 'minStock', 'unit'), { searchFields: ['name', 'category'] }],
  ['events', O.Event, 'EVENTS', f('name', 'date', 'description', 'gallery'), { readRoles: ALL }],
  ['certificates', O.Certificate, 'CERTIFICATES', f('studentId', 'type', 'serialNo', 'issuedOn', 'data'), { searchFields: ['serialNo'] }],
  ['portfolio', O.Portfolio, 'PORTFOLIO', f('studentId', 'category', 'title', 'description', 'mediaUrls', 'date'), { writeRoles: T, readRoles: ALL, searchFields: ['title'] }],
  ['notifications', O.Notification, 'NOTIFICATIONS', f('title', 'body', 'audience', 'classId'), { readRoles: ALL, searchFields: ['title'] }],
  ['meetings', O.Meeting, 'MEETINGS', f('title', 'scheduledAt', 'link', 'audience'), { readRoles: ALL, searchFields: ['title'] }],
];
for (const [path, Model, moduleKey, fields, opts = {}] of defs) router.use(`/${path}`, crudRouter({ Model, moduleKey, path, fields, ...opts }));
export default router;
