import { Router } from 'express';
import mongoose from 'mongoose';
import { normalizeTime } from '../utils/normalize.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { branchFilter, loadTenant, requireModule } from '../middleware/tenant.middleware.js';
import { crudRouter, readFilter } from '../utils/crud.js';
import { validateRecord } from '../utils/validation.js';
import * as A from '../models/academic.models.js';
import * as O from '../models/ops.models.js';
import * as C from '../modules/operations.controller.js';
import * as EX from '../modules/exams.controller.js';
import * as U from '../modules/users.controller.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { loadFamily, ownsStudent } from '../utils/family.js';
import * as AI from '../ai/ai.controller.js';
import * as LEARN from '../ai/learn.controller.js';
import * as CHAT from '../modules/chat.controller.js';
import * as TRK from '../modules/transport.controller.js';
import * as FT from '../modules/features.controller.js';
import * as WS from '../modules/website.controller.js';
import * as WSAI from '../modules/website.ai.js';
import * as RP from '../controllers/reports.controller.js';
import * as ST from '../controllers/settings.controller.js';
import * as RL from '../controllers/roles.controller.js';
import * as TA from '../controllers/teacherAccess.controller.js';
import * as G from '../controllers/groups.controller.js';
import * as CE from '../controllers/certificate.controller.js';
import * as QB from '../modules/questionbank.controller.js';
import * as GM from '../games/games.controller.js';
import * as FB from '../modules/feedback.controller.js';
import DeviceToken from '../models/DeviceToken.js';
import * as PAY from '../controllers/payments.controller.js';
import { pushConfigured, sendToUsers } from '../utils/push.js';
import * as RCD from '../modules/reportcard.controller.js';
import * as FV from '../controllers/family-view.controller.js';
import { effectiveMatrix, gate, registerDefaults } from '../utils/permissions.js';
import { syncStudentParent } from '../utils/studentParent.js';
import { FEE_NOTIFICATION_SOURCES, removeInvoiceNotifications, scheduleFeeDueNotifications } from '../utils/feeNotifications.js';
import { teacherClassIds, teacherProfile } from '../utils/teacherScope.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import Module from '../models/Module.js';
import School from '../models/School.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import * as LG from '../models/logistics.models.js';
import logisticsRouter from '../modules/logistics.routes.js';

const router = Router();
router.use(authenticate, loadTenant);
const T = ['SCHOOL_ADMIN', 'TEACHER'], ADMIN = ['SCHOOL_ADMIN'], ALL = ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'];
// Transport Logistics add-on: the Transport Manager runs transport (routes, live map, trips); the attendant helps the driver on the bus.
const LG_LM = ['SCHOOL_ADMIN', 'TRANSPORT_MANAGER'], TM = 'TRANSPORT_MANAGER';
/** Events: a holiday / event may run several days (endDate), never ending before it starts. */
function eventDates(data, existing = {}) {
  const from = data.date ?? existing.date, to = data.endDate ?? existing.endDate;
  if (data.type !== undefined && !['EVENT', 'HOLIDAY'].includes(data.type)) throw new HttpError(400, 'Choose Event or Holiday.');
  if (data.endDate === '') data.endDate = null;
  if (from && to && new Date(to) < new Date(from)) throw new HttpError(400, 'The end date cannot be before the start date.');
  if ((data.type ?? existing.type) === 'HOLIDAY' && !from) throw new HttpError(400, 'Choose the holiday date.');
  return data;
}
const MEDIA_FILE_LIMIT = 550 * 1024;
function validateMediaFiles(files, label) {
  if (files == null) return;
  if (!Array.isArray(files) || files.length > 8) throw new HttpError(400, `${label} can contain up to 8 files.`);
  let totalBytes = 0;
  for (const file of files) {
    if (typeof file !== 'string') throw new HttpError(400, `${label} contains an invalid file.`);
    if (/^https:\/\//i.test(file)) continue;
    const match = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/.exec(file);
    if (!match) throw new HttpError(400, `${label} files must be JPG, PNG, WebP, or PDF.`);
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > MEDIA_FILE_LIMIT) throw new HttpError(400, `${label} files must be 550 KB or smaller.`);
    totalBytes += bytes.length;
  }
  if (totalBytes > 6 * 1024 * 1024) throw new HttpError(400, `${label} total size cannot exceed 6 MB.`);
}
async function setEventClasses(req, data, existing = {}) {
  const classIds = [...new Set((data.classIds ?? existing.classIds ?? []).map(value => String(value?._id || value)))];
  const branchId = existing.branchId || (isSchoolAdminRole(req.user) ? req.body.branchId || req.user.branchId : req.user.branchId);
  if (classIds.some(id => !mongoose.isValidObjectId(id))) throw new HttpError(400, 'Choose valid classes for this event.');
  if (classIds.length) {
    const classes = await A.ClassRoom.find({ _id: { $in: classIds }, schoolId: req.user.schoolId, ...(branchId ? { branchId } : {}) }).select('_id').lean();
    if (classes.length !== classIds.length) throw new HttpError(400, 'Every selected event class must belong to this school branch.');
  }
  data.classIds = classIds;
  if (data.participatingSchool !== undefined) data.participatingSchool = String(data.participatingSchool || '').trim().slice(0, 150);
  return branchId;
}
async function eventBeforeCreate(req, data) {
  eventDates(data);
  validateMediaFiles(data.gallery, 'Event photos');
  const branchId = await setEventClasses(req, data);
  return { data, branchId };
}
async function eventBeforeUpdate(req, patch, existing) {
  eventDates(patch, existing);
  if ('gallery' in patch) validateMediaFiles(patch.gallery, 'Event photos');
  const merged = { ...existing, ...patch };
  if ('classIds' in patch || 'participatingSchool' in patch) await setEventClasses(req, merged, existing);
  return patch;
}
const feedbackWriters = ['PARENT', 'STUDENT', 'TEACHER'];
registerDefaults('FEEDBACK', { readRoles: ALL, createRoles: feedbackWriters, editRoles: ADMIN, deleteRoles: [] });
const CERTIFICATE_LIMIT = 4 * 1024 * 1024;
const teacherFields = ['name', 'staffId', 'staffCategory', 'photoUrl', 'phone', 'email', 'qualification', 'joiningDate', 'experienceYears', 'guardianName', 'guardianPhone', 'maritalStatus', 'employmentStatus', 'noticePeriodDays', 'basicSalary', 'salaryAllowances', 'salaryDeductions', 'userId'];
const PROFILE_IMAGE_LIMIT = 200 * 1024;
function validateProfileImage(photoUrl) {
  if (photoUrl == null || photoUrl === '') return;
  const value = String(photoUrl);
  if (!/^data:/i.test(value)) {
    if (/^(https?:\/\/|\/)/i.test(value)) return;
    throw new HttpError(400, 'Choose a valid profile image.');
  }
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new HttpError(400, 'Profile images must be PNG, JPG, or JPEG.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > PROFILE_IMAGE_LIMIT) throw new HttpError(400, 'The profile image must be 200 KB or smaller.');
  const valid = match[1] === 'png'
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!valid) throw new HttpError(400, 'The image contents do not match the selected image type.');
}

function decodeTeacherCertificate(input) {
  const contentType = String(input?.contentType || '').toLowerCase();
  const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
  if (!allowedTypes.has(contentType)) throw new HttpError(400, 'Certificate files must be PDF, JPG, or PNG.');
  const encoded = String(input?.fileBase64 || '');
  if (!encoded || encoded.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw new HttpError(400, 'The certificate file could not be read. Please choose it again.');
  const content = Buffer.from(encoded, 'base64');
  if (!content.length || content.length > CERTIFICATE_LIMIT) throw new HttpError(400, 'Each certificate must be no larger than 4 MB.');
  const validSignature = contentType === 'application/pdf'
    ? content.subarray(0, 5).toString() === '%PDF-'
    : contentType === 'image/jpeg'
      ? content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff
      : content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!validSignature) throw new HttpError(400, 'The file contents do not match the selected certificate type.');
  const fileName = String(input.fileName || 'certificate').replace(/[\\/\r\n"]/g, '_').slice(0, 150);
  const name = String(input.name || '').trim().slice(0, 120);
  if (!name) throw new HttpError(400, 'Enter a certificate name.');
  const year = input.year === '' || input.year == null ? undefined : Number(input.year);
  if (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100)) throw new HttpError(400, 'Enter a valid certificate year.');
  return { name, institution: String(input.institution || '').trim().slice(0, 120), year, fileName, contentType, content };
}

async function addTeacherCertificate(teacher, input, createdBy) {
  const certificate = await A.TeacherDocument.create({
    schoolId: teacher.schoolId, branchId: teacher.branchId, teacherId: teacher._id,
    createdBy, ...input,
  });
  const documentUrl = `/school/teachers/${teacher._id}/certificates/${certificate._id}/file`;
  try {
    const updated = await A.Teacher.findOneAndUpdate(
      { _id: teacher._id, schoolId: teacher.schoolId, branchId: teacher.branchId },
      { $push: { previousInstitutionCertificates: { certificateId: certificate._id, name: certificate.name, institution: certificate.institution, year: certificate.year, fileName: certificate.fileName, contentType: certificate.contentType, documentUrl } } },
      { new: true },
    );
    if (!updated) throw new HttpError(404, 'Teacher not found while saving the certificate.');
    return updated;
  } catch (error) {
    await certificate.deleteOne();
    throw error;
  }
}

router.post('/teachers/with-certificates', authorize(...ADMIN), requireModule('TEACHERS'), gate('create', ADMIN, 'TEACHERS'), asyncHandler(async (req, res) => {
  const branchId = req.body?.branchId;
  if (!mongoose.isValidObjectId(branchId) || !await Branch.exists({ _id: branchId, schoolId: req.user.schoolId })) throw new HttpError(400, 'Choose a valid school branch.');
  const certificateInputs = req.body?.teacherCertificates || [];
  if (!Array.isArray(certificateInputs) || certificateInputs.length > 10) throw new HttpError(400, 'Attach no more than 10 certificates at a time.');
  const certificates = certificateInputs.map(decodeTeacherCertificate);
  if (certificates.reduce((total, item) => total + item.content.length, 0) > CERTIFICATE_LIMIT) throw new HttpError(400, 'The total size of certificates for one teacher must not exceed 4 MB.');
  const data = Object.fromEntries(teacherFields.filter((field) => req.body?.[field] !== undefined).map((field) => [field, req.body[field]]));
  staffRequired(data);
  validateProfileImage(data.photoUrl);
  await validateRecord('teachers', A.Teacher, req, data, null, branchId); // duplicate Staff ID, phone, email … (same as the plain Add)
  const teacher = await A.Teacher.create({ ...data, schoolId: req.user.schoolId, branchId, createdBy: req.user._id });
  const certificateIds = [];
  try {
    let updated = teacher;
    for (const certificate of certificates) {
      updated = await addTeacherCertificate(updated, certificate, req.user._id);
      certificateIds.push(updated.previousInstitutionCertificates[updated.previousInstitutionCertificates.length - 1]?.certificateId);
    }
    res.status(201).json({ success: true, message: 'Teacher and certificates saved.', data: { item: updated } });
  } catch (error) {
    await A.TeacherDocument.deleteMany({ _id: { $in: certificateIds.filter(Boolean) }, schoolId: req.user.schoolId });
    await A.Teacher.deleteOne({ _id: teacher._id, schoolId: req.user.schoolId });
    throw error;
  }
}));

router.post('/teachers/:teacherId/certificates', authorize(...ADMIN), requireModule('TEACHERS'), gate('edit', ADMIN, 'TEACHERS'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.teacherId)) throw new HttpError(404, 'Teacher not found.');
  const teacher = await A.Teacher.findOne({ _id: req.params.teacherId, schoolId: req.user.schoolId, ...branchFilter(req) });
  if (!teacher) throw new HttpError(404, 'Teacher not found.');
  const certificate = decodeTeacherCertificate(req.body);
  const updated = await addTeacherCertificate(teacher, certificate, req.user._id);
  res.status(201).json({ success: true, message: 'Certificate uploaded.', data: { teacher: updated } });
}));

router.get('/teachers/:teacherId/certificates/:certificateId/file', authorize(...T), requireModule('TEACHERS'), gate('view', T, 'TEACHERS'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.teacherId) || !mongoose.isValidObjectId(req.params.certificateId)) throw new HttpError(404, 'Certificate not found.');
  const document = await A.TeacherDocument.findOne({
    _id: req.params.certificateId, teacherId: req.params.teacherId, schoolId: req.user.schoolId, ...branchFilter(req),
  }).select('fileName contentType content');
  if (!document) throw new HttpError(404, 'Certificate not found.');
  const storedContent = document.content;
  const content = Buffer.isBuffer(storedContent)
    ? storedContent
    : storedContent instanceof Uint8Array
      ? Buffer.from(storedContent)
      : storedContent?.buffer && Number.isInteger(storedContent.position) && typeof storedContent.value === 'function'
        ? Buffer.from(storedContent.value())
        : storedContent?.type === 'Buffer' && Array.isArray(storedContent.data)   // saved as JSON (old imports)
          ? Buffer.from(storedContent.data)
          : typeof storedContent === 'string' && storedContent
            ? Buffer.from(storedContent.replace(/^data:[^,]*,/, ''), 'base64')   // saved as base64 text
            : null;
  if (!content) throw new HttpError(500, 'Stored certificate file could not be read.');
  res.setHeader('Content-Type', document.contentType);
  res.setHeader('Content-Length', content.length);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(document.fileName)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(content);
}));

router.delete('/teachers/:teacherId/certificates/:certificateId', authorize(...ADMIN), requireModule('TEACHERS'), gate('edit', ADMIN, 'TEACHERS'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.teacherId)) throw new HttpError(404, 'Teacher not found.');
  const teacher = await A.Teacher.findOne({ _id: req.params.teacherId, schoolId: req.user.schoolId, ...branchFilter(req) });
  if (!teacher) throw new HttpError(404, 'Teacher not found.');
  if (mongoose.isValidObjectId(req.params.certificateId)) {
    const document = await A.TeacherDocument.findOne({ _id: req.params.certificateId, teacherId: teacher._id, schoolId: req.user.schoolId, branchId: teacher.branchId });
    if (!document) throw new HttpError(404, 'Certificate not found.');
    teacher.previousInstitutionCertificates = teacher.previousInstitutionCertificates.filter((item) => String(item.certificateId) !== String(document._id));
    await teacher.save();
    await document.deleteOne();
  } else {
    const legacyIndex = /^legacy-(\d+)$/.exec(req.params.certificateId);
    const legacy = legacyIndex && teacher.previousInstitutionCertificates[Number(legacyIndex[1])];
    if (!legacy || legacy.certificateId) throw new HttpError(404, 'Certificate not found.');
    teacher.previousInstitutionCertificates.splice(Number(legacyIndex[1]), 1);
    await teacher.save();
  }
  res.json({ success: true, message: 'Certificate removed.', data: { teacher } });
}));

// Which modules this school's plan unlocks (used by the sidebar)
router.get('/tenant', async (req, res, next) => { try {
  const modules = [...req.tenant.modules];
  const [rows, school] = await Promise.all([
    Module.find({ key: { $in: modules }, isActive: true, isDeleted: false }).select('key name screens').lean(),
    School.findById(req.user.schoolId).select('name theme branding logoUrl websiteAccess').lean(),
  ]);
  const moduleLabels = Object.fromEntries(rows.map(({ key, name }) => [key, name]));
  const moduleScreens = Object.fromEntries(rows.map(({ key, screens }) => [key, (screens || []).filter((screen) => screen.isActive)]));
  res.json({ success: true, data: { modules, moduleLabels, moduleScreens, schoolName: school?.name || '', website: { enabled: !!school?.websiteAccess?.enabled, type: school?.websiteAccess?.type || 'STATIC' }, theme: school?.theme || 'BLUE', branding: school?.branding || {}, logoUrl: school?.logoUrl || '', endDate: req.tenant.subscription.endDate, permissions: await effectiveMatrix(req.user.role, req.user.schoolId, req.user._id) } });
} catch (e) { next(e); } });

// Users & roles
// the Transport Manager may list driver / attendant logins only (route and crew dropdowns)
router.get('/users', (req, res, next) => (req.user.role === 'TRANSPORT_MANAGER' && ['DRIVER', 'ATTENDANT'].includes(req.query.role) && req.tenant.modules.has('LOGISTICS') ? next() : authorize(...ADMIN)(req, res, next)), U.listSchoolUsers);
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
registerDefaults('CHAT', { readRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT'], createRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT'], editRoles: SCH });
registerDefaults('ONLINE_ADMISSION', { readRoles: SCH, createRoles: SCH, editRoles: SCH });
registerDefaults('REPORTS', { readRoles: SCH, createRoles: [], editRoles: [] });
registerDefaults('WEBSITE', { readRoles: SCH, createRoles: SCH, editRoles: SCH });
registerDefaults('MULTI_BRANCH', { readRoles: SCH, createRoles: SCH, editRoles: SCH });
registerDefaults('AI_ASSISTANT', { readRoles: EVERYONE, createRoles: EVERYONE, editRoles: [] });
registerDefaults('MARKS', { readRoles: STAFF, createRoles: STAFF, editRoles: STAFF });
registerDefaults('QUESTION_PAPERS', { readRoles: T, createRoles: T, editRoles: T, deleteRoles: ADMIN });

router.get('/dashboard', authorize(...ADMIN, 'TEACHER'), RP.schoolDashboard);
router.get('/reports/overview', authorize(...ADMIN), requireModule('REPORTS'), gate('view', ADMIN, 'REPORTS'), RP.schoolOverview);
router.get('/report-card/design', authorize(...ADMIN), requireModule('EXAMS'), gate('view', ADMIN, 'EXAMS'), RCD.getDesign);
router.put('/report-card/design', authorize(...ADMIN), requireModule('EXAMS'), gate('edit', ADMIN, 'EXAMS'), RCD.saveDesign);
router.post('/report-card/design/suggest', authorize(...ADMIN), requireModule('EXAMS'), gate('create', ADMIN, 'EXAMS'), RCD.suggestDesign);
router.post('/report-card/preview', authorize(...ADMIN), requireModule('EXAMS'), gate('view', ADMIN, 'EXAMS'), RCD.previewDesign);
router.get('/question-bank/chapters', authorize(...T), requireModule('EXAMS'), gate('view', T, 'QUESTION_PAPERS'), QB.listChapters);
router.post('/question-bank/chapters', authorize(...T), requireModule('EXAMS'), gate('create', T, 'QUESTION_PAPERS'), QB.addChapter);
router.delete('/question-bank/chapters/:id', authorize(...T), requireModule('EXAMS'), gate('delete', T, 'QUESTION_PAPERS'), QB.deleteChapter);
router.post('/question-bank/generate', authorize(...T), requireModule('EXAMS'), gate('create', T, 'QUESTION_PAPERS'), QB.generateQuestions);
router.get('/question-papers', authorize(...T), requireModule('EXAMS'), gate('view', T, 'QUESTION_PAPERS'), QB.listPapers);
router.post('/question-papers', authorize(...T), requireModule('EXAMS'), gate('create', T, 'QUESTION_PAPERS'), QB.savePaper);
router.get('/question-papers/:id/pdf', authorize(...T), requireModule('EXAMS'), gate('view', T, 'QUESTION_PAPERS'), QB.paperPdf);
router.get('/question-papers/:id', authorize(...T), requireModule('EXAMS'), gate('view', T, 'QUESTION_PAPERS'), QB.getPaper);
router.put('/question-papers/:id', authorize(...T), requireModule('EXAMS'), gate('edit', T, 'QUESTION_PAPERS'), QB.savePaper);
router.delete('/question-papers/:id', authorize(...ADMIN), requireModule('EXAMS'), gate('delete', ADMIN, 'QUESTION_PAPERS'), QB.deletePaper);
router.get('/teacher-access', authorize(...ADMIN), TA.context);
router.post('/teacher-access/logins', authorize(...ADMIN), TA.createLogin);
router.get('/teacher-access/:userId', authorize(...ADMIN), TA.read);
router.put('/teacher-access/:userId', authorize(...ADMIN), TA.save);
router.post('/teacher-access/:userId/reset', authorize(...ADMIN), TA.reset);
router.get('/roles', authorize(...ADMIN), RL.listRoles);
router.put('/roles/:role/permissions', authorize(...ADMIN), RL.saveRolePermissions);
router.post('/roles/:role/reset', authorize(...ADMIN), RL.resetRolePermissions);
router.put('/users/:id/children', authorize(...ADMIN), U.setUserChildren);
router.get('/my-teacher-profile', authorize('TEACHER'), requireModule('LEAVE'), asyncHandler(async (req, res) => {
  const profile = await teacherProfile(req);
  if (!profile) throw new HttpError(404, 'Your teacher profile is not linked to this login.');
  res.json({ success: true, data: { profile: { _id: profile._id, name: profile.name, staffId: profile.staffCategory === 'OFFICE_STAFF' ? undefined : profile.staffId } } });
}));
// Parent / student: the children linked to this login (used by the app's "My children" card)
router.get('/my-children', authorize('PARENT', 'STUDENT'), U.myChildren);
router.post('/branches', authorize(...ADMIN), requireModule('MULTI_BRANCH'), gate('create', ADMIN, 'MULTI_BRANCH'), C.createBranchWithLimit);

// Custom-logic endpoints (must be registered before the generic /:id routes)
const attModule = (req) => ((req.body?.type || req.query?.type) === 'STAFF' ? 'STAFF_ATTENDANCE' : 'STUDENT_ATTENDANCE');
router.get('/attendance', authorize(...T), (req, res, next) => requireModule(attModule(req))(req, res, next), (req, res, next) => gate('view', T, attModule(req))(req, res, next), C.attendanceSheet);
router.post('/attendance/mark', authorize(...T), (req, res, next) => requireModule(attModule(req))(req, res, next), (req, res, next) => gate('create', T, attModule(req))(req, res, next), C.markAttendance);
router.get('/attendance/summary', authorize(...T), (req, res, next) => requireModule(attModule(req))(req, res, next), (req, res, next) => gate('view', T, attModule(req))(req, res, next), C.attendanceSummary);
router.get('/attendance/summary.xlsx', authorize(...T), (req, res, next) => requireModule(attModule(req))(req, res, next), (req, res, next) => gate('view', T, attModule(req))(req, res, next), C.attendanceSummaryXlsx);
router.get('/attendance/summary.pdf', authorize(...T), requireModule('STUDENT_ATTENDANCE'), gate('view', T, 'STUDENT_ATTENDANCE'), C.attendanceSummaryPdf);
router.get('/feedback', authorize(...ALL), requireModule('FEEDBACK'), gate('view', ALL, 'FEEDBACK'), FB.listFeedback);
router.post('/feedback', authorize(...feedbackWriters), requireModule('FEEDBACK'), gate('create', feedbackWriters, 'FEEDBACK'), FB.submitFeedback);
router.patch('/feedback/:id/review', authorize(...ADMIN), requireModule('FEEDBACK'), gate('edit', ADMIN, 'FEEDBACK'), FB.reviewFeedback);
const leaveDecisionRoles = [...ADMIN, 'TEACHER'];
router.patch('/leaves/:id/decision', authorize(...leaveDecisionRoles), requireModule('LEAVE'), gate('edit', leaveDecisionRoles, 'LEAVE'), C.decideLeave);
router.patch('/gate-passes/:id/decision', authorize(...ADMIN), requireModule('GATE_PASSES'), gate('edit', ADMIN, 'GATE_PASSES'), asyncHandler(async (req, res) => {
  const { status, decisionNote = '' } = req.body || {};
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, 'Invalid gate pass.');
  if (!['APPROVED', 'REJECTED'].includes(status)) throw new HttpError(400, 'Choose Approved or Rejected.');
  const pass = await O.GatePass.findOne({ _id: req.params.id, ...branchFilter(req), status: 'PENDING' });
  if (!pass) throw new HttpError(404, 'Pending gate pass not found.');
  pass.status = status;
  pass.decidedBy = req.user._id;
  pass.decidedAt = new Date();
  pass.decisionNote = String(decisionNote).trim().slice(0, 500);
  await pass.save();
  const [student, parents] = await Promise.all([
    A.Student.findOne({ _id: pass.studentId, schoolId: req.user.schoolId }).select('name').lean(),
    A.Parent.find({ schoolId: req.user.schoolId, studentIds: pass.studentId }).select('userId').lean(),
  ]);
  const recipients = [...new Set(parents.map(parent => parent.userId).filter(Boolean).map(String))];
  if (recipients.length) await O.Notification.create({
    schoolId: pass.schoolId, branchId: pass.branchId, title: `Gate pass ${status.toLowerCase()}`,
    body: `${student?.name || 'Student'}'s early-leave request was ${status.toLowerCase()}.${pass.decisionNote ? ` ${pass.decisionNote}` : ''}`,
    audience: 'TARGETED', recipientUserIds: recipients, fromDate: todayStart(), source: 'GATE_PASS_DECISION', createdBy: req.user._id,
  });
  res.json({ success: true, data: { item: pass } });
}));
router.post('/homework/:id/sign', authorize('PARENT', ...ADMIN), requireModule('HOMEWORK'), C.signHomework);
router.post('/admissions/:id/enroll', authorize(...ADMIN), requireModule('ADMISSIONS'), C.enrollAdmission);
router.post('/marks', authorize(...T), requireModule('EXAMS'), gate('edit', T, 'MARKS'), EX.enterMarks);
router.get('/exams/:id/marks-sheet', authorize(...T), requireModule('EXAMS'), gate('view', T, 'MARKS'), EX.marksSheet);
router.get('/exams/:id/results', authorize(...ALL), requireModule('EXAMS'), EX.examResults);
router.get('/my-results', authorize('PARENT', 'STUDENT'), requireModule('EXAMS'), EX.myResults);
// Parent app: a child's month of attendance (days, totals, holidays, leave) and the school calendar of a month
router.get('/my-attendance', authorize('PARENT', 'STUDENT'), requireModule('STUDENT_ATTENDANCE'), FV.myAttendance);
router.get('/calendar', authorize(...ALL), FV.calendar);
router.post('/exams/:id/publish', authorize(...T), requireModule('EXAMS'), gate('edit', T, 'MARKS'), EX.publishExam);
router.post('/exams/:id/unpublish', authorize(...ADMIN), requireModule('EXAMS'), gate('edit', ADMIN, 'MARKS'), EX.unpublishExam);
router.post('/exams/:id/report-card/:studentId/acknowledge', authorize('PARENT'), requireModule('EXAMS'), EX.acknowledgeReportCard);
router.get('/exams/:id/report-cards', authorize(...T), requireModule('EXAMS'), EX.reportCard);
router.get('/exams/:id/report-card/:studentId', authorize(...ALL), requireModule('EXAMS'), EX.reportCard);
router.get('/exams/:id/remarks', authorize(...T), requireModule('EXAMS'), EX.getRemarks);
router.put('/exams/:id/remarks', authorize(...T), requireModule('EXAMS'), EX.saveRemarks);
router.post('/exams/:id/remarks/ai', authorize(...T), requireModule('EXAMS'), EX.aiRemarks);
router.post('/fee-structures/:id/generate', authorize(...ADMIN), requireModule('FEES'), C.generateInvoices);
router.get('/fee-invoices/:id/pdf', requireModule('FEES'), gate('view', ALL, 'FEES'), C.invoicePdf);
router.post('/fee-invoices/:id/pay', authorize(...ADMIN), requireModule('FEES'), C.recordPayment);
router.get('/fee-dues', authorize(...ADMIN), requireModule('FEES'), C.feeDues);
router.post('/payroll/run', authorize(...ADMIN), requireModule('PAYROLL'), FT.runPayroll);
router.post('/payroll/mark-paid', authorize(...ADMIN), requireModule('PAYROLL'), FT.markMonthPaid);
router.get('/payroll/register.xlsx', authorize(...ADMIN), requireModule('PAYROLL'), FT.payrollRegister);
router.get('/payroll/mine', authorize('TEACHER', ...ADMIN), FT.myPayslips);
router.get('/payroll/:id/payslip.pdf', authorize('TEACHER', ...ADMIN), FT.payslipPdf);
// ---- new features (sheet 25 Dec): UDISE+ / APAAR, DPDP, ID cards & hall tickets, QR + face attendance, WhatsApp, AI insights
router.get('/feature-settings', authorize(...ADMIN), FT.getFeatureSettings);
router.put('/feature-settings', authorize(...ADMIN), FT.saveFeatureSettings);
router.get('/udise/export.csv', authorize(...ADMIN), FT.udiseExport);
router.get('/udise/check', authorize(...T), FT.udiseCheck);
router.get('/privacy/policy', authorize(...ALL), FT.privacyPolicy);
router.get('/privacy/consent', authorize(...ALL), FT.consentStatus);
router.post('/privacy/consent', authorize('PARENT', 'STUDENT'), FT.acceptConsent);
router.post('/privacy/withdraw', authorize('PARENT', 'STUDENT'), FT.withdrawConsent);
router.get('/privacy/my-data', authorize('PARENT', 'STUDENT'), FT.myData);
router.post('/privacy/requests', authorize('PARENT', 'STUDENT'), FT.createDataRequest);
router.get('/privacy/requests', authorize(...ALL), FT.listDataRequests);
router.put('/privacy/requests/:id', authorize(...ADMIN), FT.updateDataRequest);
router.get('/id-cards', authorize(...T), FT.idCards);
router.put('/id-cards/design', authorize(...ADMIN), FT.saveCardDesign);
router.post('/id-cards/ai-design', authorize(...ADMIN), FT.aiCardDesign);
router.get('/hall-tickets', authorize(...T), FT.hallTickets);
router.get('/my-id-cards', authorize(...ALL), FT.myIdCards);
router.post('/attendance/resolve', authorize(...T), FT.resolveCode);
router.post('/attendance/gate-scan', authorize(...T), FT.gateScan);
router.post('/attendance/face-checkin', authorize(...ADMIN), FT.faceCheckin);
router.put('/face/:kind/:id', authorize(...T), FT.saveFace);
router.get('/face/class/:classId', authorize(...T), FT.classFaces);
router.get('/face/staff', authorize(...ADMIN), FT.staffFaces);
router.get('/face/all', authorize(...ADMIN), FT.allFaces);
router.post('/whatsapp/test', authorize(...ADMIN), FT.whatsappTestSend);
router.get('/whatsapp/log', authorize(...ADMIN), FT.whatsappLog);
router.get('/qr.svg', FT.qrPicture);
// School Website Builder (School Admin; the Super Admin turns it on per school)
const WSA = [authorize(...ADMIN), WS.requireWebsite];
router.get('/website', ...WSA, WS.getWebsite);
router.put('/website/settings', ...WSA, WS.saveSettings);
router.post('/website/template', ...WSA, WS.chooseTemplate);
router.put('/website/menus', ...WSA, WS.saveMenus);
router.post('/website/publish', ...WSA, WS.publishSite);
router.post('/website/offline', ...WSA, WS.takeOffline);
router.put('/website/pages-order', ...WSA, WS.reorderPages);
router.post('/website/pages', ...WSA, WS.createPage);
router.get('/website/pages/:id', ...WSA, WS.getPage);
router.put('/website/pages/:id', ...WSA, WS.updatePage);
router.delete('/website/pages/:id', ...WSA, WS.deletePage);
router.post('/website/pages/:id/publish', ...WSA, WS.publishPage);
router.post('/website/pages/:id/unpublish', ...WSA, WS.unpublishPage);
router.post('/website/pages/:id/home', ...WSA, WS.setHome);
router.get('/website/pages/:id/preview', ...WSA, WS.previewLink);
router.get('/website/media', ...WSA, WS.listMedia);
router.post('/website/media', ...WSA, WS.uploadMedia);
router.put('/website/media/:id', ...WSA, WS.updateMedia);
router.delete('/website/media/:id', ...WSA, WS.deleteMedia);
router.get('/website/enquiries', ...WSA, WS.listEnquiries);
router.put('/website/enquiries/:id', ...WSA, WS.updateEnquiry);
router.post('/website/enquiries/:id/convert', ...WSA, WS.convertEnquiry);
router.post('/website/ai/section', ...WSA, WSAI.aiSection);
router.post('/website/ai/page', ...WSA, WSAI.aiPage);
router.post('/website/ai/template', ...WSA, WSAI.aiTemplate);
router.post('/website/ai/seo', ...WSA, WSAI.aiSeo);
router.get('/ai/insights', authorize(...T), FT.insights);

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

// AI Learning: a daily AI lesson per grade and language (plan module AI_ASSISTANT).
router.get('/ai-learn/today', ...aiGate, LEARN.today);
router.post('/ai-learn/explain', ...aiGate, LEARN.explain);
router.post('/ai-learn/ask', ...aiGate, LEARN.ask);
router.post('/ai-learn/answers', ...aiGate, LEARN.submitAnswers);
router.get('/ai-learn/summary', ...aiGate, LEARN.summary);
const learnStaff = [authorize(...T), requireModule('AI_ASSISTANT'), gate('create', T, 'AI_ASSISTANT')];
router.get('/ai-learn/classes', ...learnStaff, LEARN.myClasses);
router.get('/ai-learn/class', ...learnStaff, LEARN.classView);
router.post('/ai-learn/class/suggest', ...learnStaff, LEARN.suggest);
router.put('/ai-learn/class/note', ...learnStaff, LEARN.saveNote);
router.post('/ai-learn/teacher-ask', ...learnStaff, LEARN.teacherAsk);

// Parent ↔ teacher chat (plan module CHAT). Parents can also message the School office; the School Admin replies there and can read all chats.
const chatView = [authorize('PARENT', 'TEACHER', 'SCHOOL_ADMIN'), requireModule('CHAT'), gate('view', ['PARENT', 'TEACHER', 'SCHOOL_ADMIN'], 'CHAT')];
const chatWrite = [authorize('PARENT', 'TEACHER', 'SCHOOL_ADMIN'), requireModule('CHAT'), gate('create', ['PARENT', 'TEACHER', 'SCHOOL_ADMIN'], 'CHAT'), CHAT.chatAccess];
router.get('/chat/settings', ...chatView, CHAT.settings);
router.put('/chat/settings', authorize(...ADMIN), requireModule('CHAT'), gate('edit', ADMIN, 'CHAT'), CHAT.saveSettings);
router.get('/chat/contacts', ...chatView, CHAT.chatAccess, CHAT.contacts);
router.get('/chat/threads', ...chatView, CHAT.chatAccess, CHAT.threads);
router.get('/chat/unread', ...chatView, CHAT.chatAccess, CHAT.unread);
router.post('/chat/threads', ...chatWrite, CHAT.openThread);
router.get('/chat/threads/:id/messages', ...chatView, CHAT.chatAccess, CHAT.messages);
router.post('/chat/threads/:id/messages', ...chatWrite, CHAT.send);
router.put('/chat/threads/:id/messages/:postId/reaction', ...chatWrite, CHAT.react);
router.get('/chat/threads/:id/files/:fileId', ...chatView, CHAT.file);
router.post('/chat/assist', ...chatWrite, CHAT.assist);
// Play & Learn class leaderboard (works for the offline games too, so no AI module needed)
router.post('/games/score', authorize(...ALL), GM.saveScore);
router.get('/games/leaderboard', authorize(...ALL), GM.leaderboard);

// ---- Phone notifications (Firebase): the app registers its token after login and removes it at logout.
router.post('/devices', authorize(...ALL, 'DRIVER', 'ATTENDANT', 'TRANSPORT_MANAGER'), asyncHandler(async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!token || token.length > 4096) throw new HttpError(400, 'A valid device token is required.');
  const platform = ['android', 'ios', 'web'].includes(req.body?.platform) ? req.body.platform : 'android';
  await DeviceToken.findOneAndUpdate({ token }, { $set: { userId: req.user._id, schoolId: req.user.schoolId || null, role: req.user.role, platform, lastSeenAt: new Date() } }, { upsert: true, new: true });
  res.json({ success: true, data: { registered: true, pushReady: pushConfigured() } });
}));
router.delete('/devices', authorize(...ALL, 'DRIVER', 'ATTENDANT', 'TRANSPORT_MANAGER'), asyncHandler(async (req, res) => {
  const token = String(req.body?.token || req.query?.token || '').trim();
  if (token) await DeviceToken.deleteOne({ token, userId: req.user._id });
  res.json({ success: true, data: { removed: !!token } });
}));
// sheet 27 Dec mobile #13: the school admin can see whether phone notifications are set up and how many phones receive them
router.get('/devices/status', authorize(...ADMIN), asyncHandler(async (req, res) => {
  const [tokens, users] = await Promise.all([
    DeviceToken.find({ schoolId: req.user.schoolId }).select('userId role lastSeenAt').lean(),
    User.find({ schoolId: req.user.schoolId, isActive: { $ne: false } }).select('role').lean(),
  ]);
  const people = {}; for (const t of tokens) (people[t.role] ||= new Set()).add(String(t.userId));
  const logins = {}; for (const u of users || []) logins[u.role] = (logins[u.role] || 0) + 1;
  const roles = ['PARENT', 'STUDENT', 'TEACHER', 'SCHOOL_ADMIN', 'DRIVER', 'ATTENDANT', 'TRANSPORT_MANAGER'].map((role) => ({ role, withPhone: people[role]?.size || 0, logins: logins[role] || 0 }));
  res.json({ success: true, data: { configured: pushConfigured(), phones: tokens.length, roles,
    lastSeenAt: tokens.reduce((m, t) => (t.lastSeenAt && (!m || t.lastSeenAt > m) ? t.lastSeenAt : m), null) } });
}));
router.post('/devices/test', authorize(...ALL, 'DRIVER', 'ATTENDANT', 'TRANSPORT_MANAGER'), asyncHandler(async (req, res) => {
  if (!pushConfigured()) throw new HttpError(503, 'Phone notifications are not set up on the server yet (the Firebase keys are missing in the server settings).');
  const devices = await DeviceToken.countDocuments({ userId: req.user._id });
  if (!devices) throw new HttpError(404, 'This phone is not registered for notifications yet. Allow notifications in the app, then try again.');
  const r = await sendToUsers([req.user._id], { title: 'Test notification ✅', body: `Hello ${String(req.user.name || '').split(' ')[0] || 'there'}! Phone notifications are working.`, data: { url: '/home', source: 'TEST' } });
  if (!r.sent) throw new HttpError(502, `Could not send: ${r.error || 'Firebase refused the message.'}`);
  res.json({ success: true, message: `Test notification sent to ${r.sent} device(s).`, data: r });
}));

// New leave requests always start as PENDING (status changes only through /leaves/:id/decision),
// and a parent may apply only for their own child.
async function validateHomeworkTeacher(req, data, expectedBranchId) {
  if (!mongoose.isValidObjectId(data.classId)) throw new HttpError(400, 'Choose a class.');
  const classQuery = { _id: data.classId, schoolId: req.user.schoolId };
  const branchId = req.user.role === 'TEACHER' ? req.user.branchId : expectedBranchId || req.body?.branchId;
  if (branchId) classQuery.branchId = branchId;
  const cls = await A.ClassRoom.findOne(classQuery).select('branchId classTeacherId').lean();
  if (!cls) throw new HttpError(404, 'Class not found in this school or branch.');
  let subject = null;
  if (data.subjectId) {
    if (!mongoose.isValidObjectId(data.subjectId)) throw new HttpError(400, 'Choose a valid subject.');
    subject = await A.Subject.findOne({ _id: data.subjectId, schoolId: req.user.schoolId }).select('classId teacherId').lean();
    if (!subject || (subject.classId && String(subject.classId) !== String(cls._id))) throw new HttpError(400, 'Choose a subject assigned to the selected class.');
  }
  const expectedTeacherId = subject?.teacherId || cls.classTeacherId;
  if (!expectedTeacherId) throw new HttpError(400, 'Assign a teacher to this subject or class before creating homework.');
  const teacherId = data.assignedTeacherId || expectedTeacherId;
  if (String(teacherId) !== String(expectedTeacherId)) throw new HttpError(400, 'The assigned teacher must match the selected class or subject teacher.');
  const teacherQuery = { _id: teacherId, schoolId: req.user.schoolId, branchId: cls.branchId, staffCategory: { $ne: 'OFFICE_STAFF' } };
  if (req.user.role === 'TEACHER') teacherQuery.userId = req.user._id;
  const teacher = await A.Teacher.findOne(teacherQuery).select('_id').lean();
  if (!teacher) throw new HttpError(403, 'You can create homework only for your assigned class or subject.');
  return { class: cls, assignedTeacherId: teacher._id };
}
async function homeworkBeforeCreate(req, data) {
  const { class: cls, assignedTeacherId } = await validateHomeworkTeacher(req, data);
  return { data: { ...data, assignedTeacherId }, branchId: cls.branchId };
}
async function homeworkBeforeUpdate(req, patch, existing) {
  if (req.user.role === 'TEACHER' && String(existing.assignedTeacherId) !== String((await A.Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id').lean())?._id)) {
    throw new HttpError(403, 'You can update only homework assigned to you.');
  }
  const merged = { ...existing, ...patch };
  const { assignedTeacherId } = await validateHomeworkTeacher(req, merged, existing.branchId);
  return { ...patch, assignedTeacherId };
}
/** Student name, admission no and class on certificates (sheet 27 Dec web #69: the list no longer waits for the whole student list). */
async function certificateNames(req, items) {
  const ids = [...new Set(items.map((c) => c.studentId).filter(Boolean).map(String))];
  const students = ids.length ? await A.Student.find({ schoolId: req.user.schoolId, _id: { $in: ids } }).select('name admissionNo classId').lean() : [];
  const classes = new Map((await A.ClassRoom.find({ schoolId: req.user.schoolId, _id: { $in: [...new Set(students.map((s) => String(s.classId)).filter(Boolean))] } }).select('name section').lean()).map((c) => [String(c._id), `${c.name}${c.section ? ' - ' + c.section : ''}`]));
  const byId = new Map(students.map((s) => [String(s._id), s]));
  return items.map((c) => { const s = byId.get(String(c.studentId)); return { ...c, studentName: s?.name || '', admissionNo: s?.admissionNo || '', classId: c.classId || s?.classId, className: s ? classes.get(String(s.classId)) || '' : '' }; });
}
/** Subject and assigned-teacher names on homework, so parents / students see them (they cannot read the Subjects or Staff lists). */
async function homeworkNames(req, items) {
  const subjectIds = [...new Set(items.map((h) => h.subjectId).filter(Boolean).map(String))];
  const teacherIds = [...new Set(items.map((h) => h.assignedTeacherId).filter(Boolean).map(String))];
  const [subjects, teachers] = await Promise.all([
    subjectIds.length ? A.Subject.find({ schoolId: req.user.schoolId, _id: { $in: subjectIds } }).select('name').lean() : [],
    teacherIds.length ? A.Teacher.find({ schoolId: req.user.schoolId, _id: { $in: teacherIds } }).select('name').lean() : [],
  ]);
  const sn = new Map(subjects.map((x) => [String(x._id), x.name])), tn = new Map(teachers.map((x) => [String(x._id), x.name]));
  return items.map((h) => ({ ...h, subjectName: sn.get(String(h.subjectId)) || '', assignedTeacherName: tn.get(String(h.assignedTeacherId)) || '' }));
}
async function syncHomeworkNotification(req, homework) {
  const title = `Homework: ${homework.title}`;
  const due = homework.dueDate ? ` Due ${new Date(homework.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}.` : '';
  const [named] = await homeworkNames(req, [homework.toObject ? homework.toObject() : homework]);
  const who = [named.subjectName, named.assignedTeacherName ? `by ${named.assignedTeacherName}` : ''].filter(Boolean).join(' · ');
  const values = { schoolId: homework.schoolId, branchId: homework.branchId, title, body: `${who ? who + ' – ' : ''}New homework "${homework.title}" is available.${due}`, audience: 'CLASS', classId: homework.classId, source: 'HOMEWORK', createdBy: homework.createdBy || req.user._id, fromDate: todayStart(), toDate: null };
  const existing = homework.notificationId && await O.Notification.findOne({ _id: homework.notificationId, schoolId: homework.schoolId }).select('_id').lean();
  if (existing) {
    await O.Notification.updateOne({ _id: homework.notificationId, schoolId: homework.schoolId }, { $set: { ...values, readBy: [] } });
  } else {
    const notification = await O.Notification.create(values);
    homework.notificationId = notification._id;
    await homework.save();
  }
}
async function homeworkAfterDelete(_req, homework) {
  if (homework.notificationId) await O.Notification.deleteOne({ _id: homework.notificationId, schoolId: homework.schoolId });
}
const homeworkAfterCreate = syncHomeworkNotification;
const homeworkAfterUpdate = syncHomeworkNotification;

async function leaveBeforeCreate(req, data) {
  data.status = 'PENDING';
  if (!['STUDENT', 'STAFF'].includes(data.applicantType)) throw new HttpError(400, 'Choose Student or Staff.');
  if (!['LEAVE', 'OD', 'PERMISSION'].includes(data.leaveType || 'LEAVE')) throw new HttpError(400, 'Choose Leave, OD, or Permission.');
  data.leaveType ||= 'LEAVE';
  if (data.leaveType === 'PERMISSION' && !['TEACHER', 'STUDENT'].includes(req.user.role)) throw new HttpError(403, 'Permission requests are available to teachers and students.');
  if (req.user.role === 'TEACHER' && data.applicantType !== 'STAFF') throw new HttpError(403, 'Teachers can request leave only for themselves.');
  if (req.user.role === 'TEACHER') {
    const ownTeacher = await teacherProfile(req);
    if (!ownTeacher) throw new HttpError(404, 'Your teacher profile is not linked to this login.');
    data.applicantId = ownTeacher._id;
  }
  if (!mongoose.isValidObjectId(data.applicantId)) throw new HttpError(400, 'Choose the student / staff member.');
  if (data.fromDate && data.toDate && new Date(data.toDate) < new Date(data.fromDate)) throw new HttpError(400, 'The "To" date cannot be before the "From" date.');
  const schoolId = req.user.schoolId;
  let branchId;
  if (req.user.role === 'PARENT' || req.user.role === 'STUDENT') {
    const family = await loadFamily(req);
    if (data.applicantType !== 'STUDENT' || !ownsStudent(family, data.applicantId)) {
      throw new HttpError(403, req.user.role === 'STUDENT' ? 'You can only apply for leave for yourself.' : 'You can only apply for leave for your own child.');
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
    const teacherQuery = { _id: data.applicantId, schoolId };
    if (req.user.role === 'TEACHER') teacherQuery.userId = req.user._id;
    const t = await A.Teacher.findOne(teacherQuery).lean();
    if (!t) throw new HttpError(404, 'Staff member not found.');
    if (req.user.role === 'TEACHER' && String(t.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This staff member belongs to another branch.');
    const year = await A.AcademicYear.findOne({ schoolId, isCurrent: true }).select('_id').lean();
    Object.assign(data, { applicantName: t.name, academicYearId: year?._id });
    branchId = t.branchId;
  }
  await normalizeAndCheckLeave(req, data);
  return { data, branchId };
}

function normalizedLeaveDate(value, label) {
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof value === 'string' ? value.trim() : '');
  if (ymd) return new Date(Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3]));
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new HttpError(400, `Choose a valid ${label} date.`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
async function normalizeAndCheckLeave(req, data, existing = null) {
  if (!['LEAVE', 'OD', 'PERMISSION'].includes(data.leaveType)) throw new HttpError(400, 'Choose Leave, OD, or Permission.');
  if (data.leaveType === 'PERMISSION' && !['STAFF', 'STUDENT'].includes(data.applicantType)) throw new HttpError(400, 'Permission requests are available to teachers and students.');
  const fromDate = normalizedLeaveDate(data.fromDate, 'From');
  const toDate = normalizedLeaveDate(data.toDate, 'To');
  if (toDate < fromDate) throw new HttpError(400, 'The "To" date cannot be before the "From" date.');
  data.fromDate = fromDate;
  data.toDate = toDate;
  if (data.leaveType === 'PERMISSION') {
    if (fromDate.getTime() !== toDate.getTime()) throw new HttpError(400, 'Permission requests must be for one day.');
    const fromTime = normalizeTime(data.fromTime);
    const toTime = normalizeTime(data.toTime);
    if (fromTime === null || toTime === null || !fromTime || !toTime) throw new HttpError(400, 'Choose valid start and end times for the permission request.');
    const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
    const duration = minutes(toTime) - minutes(fromTime);
    if (duration <= 0) throw new HttpError(400, 'Permission end time must be after the start time.');
    data.fromTime = fromTime;
    data.toTime = toTime;
    data.durationHours = Number((duration / 60).toFixed(2));
  } else {
    data.fromTime = '';
    data.toTime = '';
    data.durationHours = null;
  }
  if (!mongoose.isValidObjectId(data.applicantId)) return;
  if (['OD', 'PERMISSION'].includes(data.leaveType) && ['TEACHER', 'STUDENT'].includes(req.user.role)) {
    const existingAppliedLeave = await O.Leave.findOne({
      schoolId: req.user.schoolId, applicantId: data.applicantId, status: { $in: ['PENDING', 'APPROVED'] },
      fromDate: { $lte: toDate }, toDate: { $gte: fromDate }, ...(existing ? { _id: { $ne: existing._id } } : {}),
    }).select('_id leaveType').lean();
    if (existingAppliedLeave) throw new HttpError(409, `A leave or approved/applied leave already exists for this person on ${fromDate.toISOString().slice(0, 10)}. Please use a different date.`);
  }
  if (['OD', 'PERMISSION'].includes(data.leaveType)) {
    const coveringLeave = await O.Leave.findOne({
      schoolId: req.user.schoolId,
      applicantId: data.applicantId,
      leaveType: 'LEAVE',
      status: { $in: ['PENDING', 'APPROVED'] },
      fromDate: { $lte: toDate },
      toDate: { $gte: fromDate },
      ...(existing ? { _id: { $ne: existing._id } } : {}),
    }).select('_id').lean();
    if (coveringLeave) throw new HttpError(409, `A leave request already exists for this person on ${fromDate.toISOString().slice(0, 10)}.`);
  }
  const school = await School.findById(req.user.schoolId).select('leaveSettings').lean();
  const blockTypes = school?.leaveSettings?.duplicateBlockTypes || ['LEAVE', 'OD'];
  // sheet 25 Dec #61: a day with a full leave cannot also have OD, permission or any other request (and the other way round)
  const types = data.leaveType === 'LEAVE' ? null : blockTypes.includes(data.leaveType) ? ['LEAVE', data.leaveType] : ['LEAVE'];
  const duplicate = await O.Leave.findOne({
    schoolId: req.user.schoolId,
    applicantId: data.applicantId,
    ...(types ? { leaveType: { $in: types } } : {}),
    status: { $in: ['PENDING', 'APPROVED'] },
    fromDate: { $lte: toDate },
    toDate: { $gte: fromDate },
    ...(existing ? { _id: { $ne: existing._id } } : {}),
  }).select('_id').lean();
  if (duplicate) {
    const other = await O.Leave.findById(duplicate._id).select('leaveType').lean();
    const t = String(other?.leaveType || data.leaveType).toLowerCase();
    throw new HttpError(409, other?.leaveType === 'LEAVE' && data.leaveType !== 'LEAVE'
      ? `Leave is already applied for this date, so ${String(data.leaveType).toLowerCase()} cannot be applied on the same date.`
      : `A ${t} request already exists for this person on an overlapping date.`);
  }
}

async function leaveBeforeUpdate(req, patch, existing) {
  if (!['PENDING'].includes(existing.status) && !isSchoolAdminRole(req.user)) throw new HttpError(409, 'Only pending leave requests can be edited.');
  if (req.user.role === 'TEACHER') {
    const teacher = await teacherProfile(req);
    if (!teacher || existing.applicantType !== 'STAFF' || String(existing.applicantId) !== String(teacher._id)) {
      throw new HttpError(403, 'You can edit only your own leave request.');
    }
  } else if (req.user.role === 'PARENT' || req.user.role === 'STUDENT') {
    const family = await loadFamily(req);
    if (existing.applicantType !== 'STUDENT' || !ownsStudent(family, existing.applicantId)) {
      throw new HttpError(403, req.user.role === 'STUDENT' ? 'You can edit only your own leave request.' : 'You can edit only your child’s leave request.');
    }
  }
  const data = {
    ...existing,
    ...patch,
    applicantType: existing.applicantType,
    applicantId: existing.applicantId,
    applicantName: existing.applicantName,
    classId: existing.classId,
    academicYearId: existing.academicYearId,
  };
  if (data.leaveType === 'PERMISSION' && patch.fromDate && patch.toDate === undefined) data.toDate = patch.fromDate;
  await normalizeAndCheckLeave(req, data, existing);
  return Object.fromEntries(Object.entries(data).filter(([key]) => ['leaveType', 'fromDate', 'toDate', 'fromTime', 'toTime', 'durationHours', 'reason'].includes(key)));
}

async function leaveBeforeDelete(req, existing) {
  if (isSchoolAdminRole(req.user)) return;
  if (existing.status !== 'PENDING') throw new HttpError(409, 'Only pending leave requests can be deleted.');
  if (req.user.role === 'TEACHER') {
    const teacher = await teacherProfile(req);
    if (!teacher || existing.applicantType !== 'STAFF' || String(existing.applicantId) !== String(teacher._id)) {
      throw new HttpError(403, 'You can delete only your own leave request.');
    }
    return;
  }
  if (req.user.role === 'PARENT' || req.user.role === 'STUDENT') {
    const family = await loadFamily(req);
    if (existing.applicantType !== 'STUDENT' || !ownsStudent(family, existing.applicantId)) {
      throw new HttpError(403, req.user.role === 'STUDENT' ? 'You can delete only your own leave request.' : 'You can delete only your child’s leave request.');
    }
  }
}
async function leaveAfterCreate(req, leave) {
  if (leave.applicantType !== 'STAFF') return;
  const admins = await User.find({
    schoolId: leave.schoolId,
    role: 'SCHOOL_ADMIN',
    isActive: { $ne: false },
  }).select('_id').lean();
  const recipientUserIds = admins.map(admin => admin._id);
  if (!recipientUserIds.length) return;
  const dates = leave.fromDate && leave.toDate
    ? `${new Date(leave.fromDate).toLocaleDateString('en-IN')} – ${new Date(leave.toDate).toLocaleDateString('en-IN')}`
    : 'Dates not specified';
  await O.Notification.create({
    schoolId: leave.schoolId,
    branchId: leave.branchId,
    title: `Staff leave request: ${leave.applicantName}`,
    body: `${leave.applicantName} submitted a leave request (${dates}).${leave.reason ? ` ${leave.reason}` : ''}`,
    audience: 'TARGETED',
    recipientUserIds,
    fromDate: todayStart(),
    source: 'LEAVE_REQUEST',
    createdBy: req.user._id,
  });
}
async function leaveReadExtra(req) {
  if (req.user.role !== 'TEACHER') return null;
  const [teacher, login] = await Promise.all([
    teacherProfile(req),
    User.findOne({ _id: req.user._id, schoolId: req.user.schoolId, role: 'TEACHER' }).select('classIds branchId').lean(),
  ]);
  const classes = teacher ? await A.ClassRoom.find({
    schoolId: req.user.schoolId,
    ...(req.user.branchId ? { branchId: req.user.branchId } : {}),
    $or: [{ classTeacherId: teacher._id }],
  }).distinct('_id') : [];
  const [subjectClassIds, accountClassIds] = await Promise.all([
    teacher ? A.Subject.distinct('classId', { schoolId: req.user.schoolId, teacherId: teacher._id }) : [],
    login?.classIds?.length ? A.ClassRoom.find({
      _id: { $in: login.classIds },
      schoolId: req.user.schoolId,
      ...(login.branchId ? { branchId: login.branchId } : {}),
    }).distinct('_id') : [],
  ]);
  const assignedClasses = [...new Set([...classes, ...subjectClassIds, ...accountClassIds].filter(Boolean).map(String))];
  const visible = [];
  if (teacher) visible.push({ applicantType: 'STAFF', applicantId: teacher._id });
  if (assignedClasses.length) visible.push({ applicantType: 'STUDENT', classId: { $in: assignedClasses } });
  return visible.length ? { $or: visible } : { _id: null };
}

router.get('/leave-settings', authorize(...ADMIN), requireModule('LEAVE'), gate('view', ADMIN, 'LEAVE'), asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('leaveSettings').lean();
  res.json({ success: true, data: { duplicateBlockTypes: (school?.leaveSettings?.duplicateBlockTypes || ['LEAVE', 'OD']).filter(type => ['LEAVE', 'OD', 'PERMISSION'].includes(type)) } });
}));
router.put('/leave-settings', authorize(...ADMIN), requireModule('LEAVE'), gate('edit', ADMIN, 'LEAVE'), asyncHandler(async (req, res) => {
  const values = req.body?.duplicateBlockTypes;
  const allowed = new Set(['LEAVE', 'OD', 'PERMISSION']);
  if (!Array.isArray(values) || values.some(value => !allowed.has(value))) throw new HttpError(400, 'Choose valid leave request types for duplicate blocking.');
  const duplicateBlockTypes = [...new Set(values)];
  const school = await School.findByIdAndUpdate(req.user.schoolId, { $set: { 'leaveSettings.duplicateBlockTypes': duplicateBlockTypes } }, { new: true }).select('leaveSettings').lean();
  if (!school) throw new HttpError(404, 'School not found.');
  res.json({ success: true, data: { duplicateBlockTypes: school.leaveSettings.duplicateBlockTypes.filter(type => ['LEAVE', 'OD', 'PERMISSION'].includes(type)) } });
}));

// Timetable: store times as HH:MM and make sure a period ends after it starts.
async function periodBeforeCreate(req, data) {
  for (const k of ['startTime', 'endTime']) {
    if (data[k] === undefined) continue;
    const t = normalizeTime(data[k]);
    if (t === null) throw new HttpError(400, `${k === 'startTime' ? 'Start' : 'End'} time is not a valid time.`);
    data[k] = t;
  }
  if (data.startTime && data.endTime && data.endTime <= data.startTime) throw new HttpError(400, 'End time must be after the start time.');
  if (data.teacherId) await validateTeachingStaff(req, data.teacherId, req.body?.branchId || req.user.branchId);
  return { data };
}

// ---- Class / admission group rule: a Group (Bio-Maths, Computer Science ...) exists only for 11th and 12th.
const isSenior = (n) => /^(grade|class|std|standard)?(11|12|xi|xii)(th)?$/.test(String(n || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
async function checkGroup(req, className, group) {
  if (!group) return;
  if (!isSenior(className)) throw new HttpError(400, 'A group can be chosen only for 11th and 12th standard.');
  if (!(await G.groupNames(req.user.schoolId)).includes(group)) throw new HttpError(400, 'Choose a group from the Group master.');
}
async function validateTeachingStaff(req, teacherId, branchId) {
  if (!teacherId) return;
  if (!mongoose.isValidObjectId(teacherId)) throw new HttpError(400, 'Choose a valid teacher.');
  const filter = { _id: teacherId, schoolId: req.user.schoolId, staffCategory: { $ne: 'OFFICE_STAFF' } };
  if (branchId) filter.branchId = branchId;
  if (!await A.Teacher.exists(filter)) throw new HttpError(400, 'Office staff cannot be assigned as a class or subject teacher.');
}
const classBeforeCreate = async (req, data) => {
  const branchId = isSchoolAdminRole(req.user) ? req.body.branchId || req.user.branchId : req.user.branchId;
  await validateTeachingStaff(req, data.classTeacherId, branchId);
  await checkGroup(req, data.name, data.group);
  if (!isSenior(data.name)) delete data.group;
  return { data };
};
const classBeforeUpdate = async (req, patch, existing) => {
  await validateTeachingStaff(req, patch.classTeacherId ?? existing.classTeacherId, existing.branchId);
  if ('name' in patch || 'group' in patch) {
    const name = patch.name ?? existing.name, group = 'group' in patch ? patch.group : existing.group;
    await checkGroup(req, name, group); if (!isSenior(name)) patch.group = '';
  }
  return patch;
};
async function subjectBeforeCreate(req, data) {
  let branchId = isSchoolAdminRole(req.user) ? req.body.branchId || req.user.branchId : req.user.branchId;
  if (data.classId) {
    const cls = await A.ClassRoom.findOne({ _id: data.classId, schoolId: req.user.schoolId, ...branchFilter(req) }).select('branchId').lean();
    if (!cls) throw new HttpError(404, 'Class not found in this school or branch.');
    branchId = cls.branchId;
  }
  await validateTeachingStaff(req, data.teacherId, branchId);
  return { data, ...(branchId ? { branchId } : {}) };
}
async function subjectBeforeUpdate(req, patch, existing) {
  const classId = patch.classId ?? existing.classId;
  let branchId = existing.branchId;
  if (classId) {
    const cls = await A.ClassRoom.findOne({ _id: classId, schoolId: req.user.schoolId, branchId }).select('branchId').lean();
    if (!cls) throw new HttpError(404, 'Class not found in this school branch.');
    branchId = cls.branchId;
  }
  await validateTeachingStaff(req, patch.teacherId ?? existing.teacherId, branchId);
  return patch;
}
// Admissions: class, parent name and mobile are required (website, app and CSV).
function admissionRequired(d) {
  for (const [k, label] of [['applicantName', 'Applicant name'], ['appliedClass', 'Applied class'], ['parentName', 'Parent name'], ['phone', 'Parent mobile number']]) {
    if (!String(d[k] ?? '').trim()) throw new HttpError(400, `${label} is required.`);
  }
}
// Setting the status to Enrolled (form or app) creates the student, like the Enroll button. Rejected applications never do.
// Changing the status again later (e.g. Enrolled → Rejected) keeps the student record.
async function admissionEnrollFromStatus(req, patch, existing) {
  const enrollAdmissionNo = patch.enrollAdmissionNo, enrollClassId = patch.enrollClassId;
  delete patch.enrollAdmissionNo; delete patch.enrollClassId;
  if (patch.status !== 'ENROLLED' || existing?.status === 'ENROLLED') return;
  if (existing?.studentId && await A.Student.exists({ _id: existing.studentId, schoolId: req.user.schoolId })) return; // already has a student
  const adm = { ...(existing || {}), ...patch, schoolId: req.user.schoolId, branchId: existing?.branchId || patch.branchId };
  const student = await C.studentFromAdmission(req, adm, { admissionNo: enrollAdmissionNo, classId: enrollClassId });
  patch.studentId = student._id;
}
const admissionBeforeCreate = async (req, data) => {
  validateProfileImage(data.photoUrl); admissionRequired(data);
  await checkGroup(req, data.appliedClass, data.appliedGroup); if (!isSenior(data.appliedClass)) delete data.appliedGroup;
  if (data.status === 'ENROLLED') {
    const branchId = isSchoolAdminRole(req.user) ? req.body.branchId || req.user.branchId : req.user.branchId;
    await admissionEnrollFromStatus(req, data, { branchId, status: 'NEW' });
  } else { delete data.enrollAdmissionNo; delete data.enrollClassId; }
  return { data };
};
async function admissionAfterDelete(req, admission) {
  // Deleting an enrolled admission also deletes the student it created (and unlinks that student from its parent).
  if (!admission.studentId) return;
  await A.Parent.updateMany({ schoolId: req.user.schoolId, studentIds: admission.studentId }, { $pull: { studentIds: admission.studentId } });
  await A.Student.deleteOne({ _id: admission.studentId, schoolId: req.user.schoolId });
}
const admissionBeforeUpdate = async (req, patch, existing) => {
  admissionRequired({ ...existing, ...patch });
  await admissionEnrollFromStatus(req, patch, existing);
  if ('photoUrl' in patch) validateProfileImage(patch.photoUrl);
  if ('appliedClass' in patch || 'appliedGroup' in patch) {
    const cl = patch.appliedClass ?? existing.appliedClass, g = 'appliedGroup' in patch ? patch.appliedGroup : existing.appliedGroup;
    await checkGroup(req, cl, g); if (!isSenior(cl)) patch.appliedGroup = '';
  }
  return patch;
};
async function admissionAfterUpdate(_req, admission, existing) {
  if (!admission.studentId) return;
  if (admission.status === 'REJECTED') {
    await A.Student.updateOne({ _id: admission.studentId, schoolId: admission.schoolId }, { $set: { status: 'REJECTED' } });
  } else if (existing.status === 'REJECTED') {
    await A.Student.updateOne({ _id: admission.studentId, schoolId: admission.schoolId, status: 'REJECTED' }, { $set: { status: 'ACTIVE' } });
  }
}

// ---- Exams: marks must make sense
function checkSchedule(data, { requireTimes = true } = {}) {
  if (data.startDate && data.endDate && new Date(data.endDate) < new Date(data.startDate)) throw new HttpError(400, 'The exam end date cannot be before the start date.');
  const subjects = (data.schedule || []).map((row) => row.subjectId).filter(Boolean).map(String);
  if (new Set(subjects).size !== subjects.length) throw new HttpError(400, 'Choose a subject only once in the exam schedule.');
  // every subject date must be inside the exam's Start date – End date
  const ymd = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
  const from = ymd(data.startDate), to = ymd(data.endDate);
  for (const row of data.schedule || []) {
    if (!row.date) continue;
    const d = ymd(row.date);
    if ((from && d < from) || (to && d > to)) throw new HttpError(400, `Each subject date must be between the exam start date${from ? ' (' + from + ')' : ''} and end date${to ? ' (' + to + ')' : ''}.`);
  }
  for (const row of data.schedule || []) {
    if (!row.subjectId && Object.values(row.toObject ? row.toObject() : row).some((value) => value !== '' && value != null)) throw new HttpError(400, 'Choose a subject for every schedule row.');
    if (row.subjectId && (requireTimes || row.startTime || row.endTime) && (!row.startTime || !row.endTime)) throw new HttpError(400, 'Choose both start and end times for every scheduled subject.');
    if (row.startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.startTime)) throw new HttpError(400, 'Enter a valid subject start time.');
    if (row.endTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.endTime)) throw new HttpError(400, 'Enter a valid subject end time.');
    if (row.startTime && row.endTime && row.endTime <= row.startTime) throw new HttpError(400, 'Each subject end time must be after its start time.');
    if (row.maxMarks === undefined && row.passMarks === undefined) continue;
    if (!(Number(row.maxMarks) > 0)) throw new HttpError(400, 'Max marks must be greater than zero for every subject row.');
    if (row.passMarks !== undefined && row.passMarks !== '' && (!(Number(row.passMarks) >= 0) || Number(row.passMarks) > Number(row.maxMarks))) throw new HttpError(400, 'Min (pass) marks cannot be more than the max marks.');
  }
}
async function setExamClasses(req, data, existing) {
  const selected = data.classId ? [data.classId] : data.classIds ?? (existing ? [existing.classId || existing.classIds?.[0]] : []);
  if (!Array.isArray(selected) || !selected.length || selected.some((id) => !mongoose.isValidObjectId(id))) throw new HttpError(400, 'Choose at least one valid class.');
  const ids = [...new Set(selected.map(String))];
  if (ids.length !== selected.length) throw new HttpError(400, 'Choose each class only once.');
  const classes = await A.ClassRoom.find({ _id: { $in: ids }, schoolId: req.user.schoolId }).select('_id branchId').lean();
  if (classes.length !== ids.length) throw new HttpError(400, 'One or more selected classes could not be found.');
  const branchIds = new Set(classes.map((item) => String(item.branchId)));
  if (branchIds.size !== 1 || (existing && String(classes[0].branchId) !== String(existing.branchId))) {
    throw new HttpError(400, 'All exam classes must belong to the same branch.');
  }
  data.classIds = ids;
  data.classId = ids[0];
  return classes[0].branchId;
}
async function validateExamSubjects(req, data) {
  const classId = data.classId || data.classIds?.[0];
  const subjectIds = [...new Set((data.schedule || []).map(row => row.subjectId).filter(Boolean).map(String))];
  if (!subjectIds.length) return;
  const subjects = await A.Subject.find({ _id: { $in: subjectIds }, schoolId: req.user.schoolId, classId }).select('_id').lean();
  if (subjects.length !== subjectIds.length) throw new HttpError(400, 'Choose subjects assigned to the selected class only.');
}
/** Same class with the same Start and End dates cannot get a second exam. */
async function checkDuplicateExam(req, data, id) {
  const classIds = (data.classIds?.length ? data.classIds : [data.classId]).filter(Boolean).map(String);
  if (!classIds.length) return;
  const dayKey = value => value ? new Date(value).toISOString().slice(0, 10) : '';
  const start = dayKey(data.startDate), end = dayKey(data.endDate);
  const requestedDates = new Set([start, end, ...(data.schedule || []).map(row => dayKey(row.date))].filter(Boolean));
  const otherExams = await O.Exam.find({ schoolId: req.user.schoolId, ...(id ? { _id: { $ne: id } } : {}),
    $or: [{ classIds: { $in: classIds } }, { classId: { $in: classIds } }] }).select('name startDate endDate schedule').lean();
  for (const other of otherExams) {
    const otherStart = dayKey(other.startDate), otherEnd = dayKey(other.endDate);
    const scheduledDates = new Set((other.schedule || []).map(row => dayKey(row.date)).filter(Boolean));
    const dateCollision = [...requestedDates].some(date => (otherStart && otherEnd && date >= otherStart && date <= otherEnd) || scheduledDates.has(date));
    const rangesOverlap = start && end && otherStart && otherEnd && start <= otherEnd && end >= otherStart;
    if (dateCollision || rangesOverlap) throw new HttpError(409, `An exam (${other.name}) already uses a date selected for this class.`);
  }
}
const examBeforeCreate = async (req, data) => {
  checkSchedule(data);
  const branchId = await setExamClasses(req, data);
  await validateExamSubjects(req, data);
  await checkDuplicateExam(req, data);
  return { data, branchId };
};
const examBeforeUpdate = async (req, patch, existing) => {
  if ('classIds' in patch || 'classId' in patch) await setExamClasses(req, patch, existing);
  // Published results are final: unpublish first to change the exam (sheet 24 Dec #42)
  if (existing.published) throw new HttpError(409, 'Results are published, so this exam cannot be edited. Unpublish the results first.');
  const merged = { ...existing, ...patch };
  checkSchedule(merged, { requireTimes: 'schedule' in patch });
  await validateExamSubjects(req, merged);
  await checkDuplicateExam(req, merged, existing._id);
  return patch;
};
const examBeforeDelete = async (_req, existing) => {
  if (existing.published) throw new HttpError(409, 'Results are published, so this exam cannot be deleted. Unpublish the results first.');
};
const examsForViewer = async (req, records) => {
  if (!['PARENT', 'STUDENT'].includes(req.user.role)) return records;
  const family = await loadFamily(req);
  const visibleClassIds = new Set(family.classIds.map(String));
  return records.map((exam) => {
    const classIds = (exam.classIds?.length ? exam.classIds : [exam.classId]).filter((id) => visibleClassIds.has(String(id)));
    return { ...exam, classIds, classId: classIds[0] };
  });
};

router.post('/parents/with-login', authorize(...ADMIN), requireModule('PARENTS'), gate('create', ADMIN, 'PARENTS'), asyncHandler(async (req, res) => {
  const password = String(req.body?.password || '');
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid parent username / email.');
  if (password.length < 10) throw new HttpError(400, 'Password must be at least 10 characters.');
  const data = {
    name: String(req.body?.name || '').trim(),
    phone: String(req.body?.phone || '').trim(),
    email,
    occupation: req.body?.occupation,
    guardianName: req.body?.guardianName,
    studentIds: req.body?.studentIds,
  };
  await validateParentContact(req, data);
  const branchId = await validatedParentStudents(req, data);
  await validateRecord('parents', A.Parent, req, data, null, branchId);
  if (await User.exists({ email })) throw new HttpError(409, 'This username / email is already registered.');
  const user = await User.create({ name: data.name, email, password, role: 'PARENT', schoolId: req.user.schoolId, branchId });
  let parent;
  try {
    parent = await A.Parent.create({ ...data, userId: user._id, schoolId: req.user.schoolId, branchId, createdBy: req.user._id });
    await syncParentStudents(parent);
  } catch (error) {
    if (parent) await A.Parent.deleteOne({ _id: parent._id, schoolId: req.user.schoolId });
    await User.deleteOne({ _id: user._id, schoolId: req.user.schoolId });
    throw error;
  }
  res.status(201).json({ success: true, data: { item: parent } });
}));
const validateStudentParent = (data) => {
  const hasName = !!String(data.parentName || '').trim(), hasPhone = !!String(data.parentPhone || '').trim();
  if (hasName !== hasPhone) throw new HttpError(400, 'Enter both the parent name and mobile number.');
};
// Students: status, date of birth and gender are required (website, app and CSV).
function studentRequired(d) {
  if (!['ACTIVE', 'TC_ISSUED', 'ALUMNI', 'REJECTED'].includes(d.status)) throw new HttpError(400, 'Status is required.');
  if (!d.dob) throw new HttpError(400, 'Date of birth is required.');
  if (!['MALE', 'FEMALE', 'OTHER'].includes(d.gender)) throw new HttpError(400, 'Gender is required.');
}
const studentBeforeCreate = async (req, data) => { data.status ||= 'ACTIVE'; studentRequired(data); validateProfileImage(data.photoUrl); validateStudentParent(data); await FT.checkGovIds(req, data); return { data }; };
const studentBeforeUpdate = async (req, patch, existing) => {
  await FT.checkGovIds(req, patch, existing);
  // Older students saved without DOB / gender: only checked when those fields are edited.
  for (const k of ['status', 'dob', 'gender']) if (k in patch && !patch[k]) throw new HttpError(400, `${{ status: 'Status', dob: 'Date of birth', gender: 'Gender' }[k]} is required.`);
  if ('photoUrl' in patch) validateProfileImage(patch.photoUrl); validateStudentParent({ ...existing, ...patch }); return patch;
};
// Staff: joining date, working status and the three salary values are required (website, app and CSV).
const STAFF_REQUIRED = [['joiningDate', 'Joining date'], ['employmentStatus', 'Working status'], ['basicSalary', 'Basic salary'], ['salaryAllowances', 'Salary allowances'], ['salaryDeductions', 'Salary deductions']];
function staffRequired(d, keys = STAFF_REQUIRED.map(([k]) => k)) {
  for (const [k, label] of STAFF_REQUIRED) if (keys.includes(k) && (d[k] === undefined || d[k] === null || String(d[k]).trim() === '')) throw new HttpError(400, `${label} is required.`);
  if (d.employmentStatus !== undefined && !['WORKING', 'NOTICE_PERIOD', 'RELIEVED'].includes(d.employmentStatus)) throw new HttpError(400, 'Choose a valid working status.');
}
const teacherBeforeCreate = async (_req, data) => { staffRequired(data); validateProfileImage(data.photoUrl); return { data }; };
const teacherBeforeUpdate = async (_req, patch, existing) => {
  if ('photoUrl' in patch) validateProfileImage(patch.photoUrl);
  staffRequired(patch, STAFF_REQUIRED.map(([k]) => k).filter((k) => k in patch)); // an edit cannot empty a required field
  const category = patch.staffCategory ?? existing.staffCategory ?? 'TEACHER';
  if (category === 'OFFICE_STAFF' && existing.staffCategory !== 'OFFICE_STAFF') {
    const [classAssignment, subjectAssignment, timetableAssignment, sessionAssignment, accountAssignment] = await Promise.all([
      A.ClassRoom.exists({ schoolId: existing.schoolId, classTeacherId: existing._id }),
      A.Subject.exists({ schoolId: existing.schoolId, teacherId: existing._id }),
      O.Period.exists({ schoolId: existing.schoolId, teacherId: existing._id }),
      O.ExtraSession.exists({ schoolId: existing.schoolId, staffId: existing._id, status: 'ACTIVE' }),
      existing.userId ? User.exists({ _id: existing.userId, classIds: { $exists: true, $ne: [] } }) : null,
    ]);
    if (classAssignment || subjectAssignment || timetableAssignment || sessionAssignment || accountAssignment) throw new HttpError(409, 'Reassign this staff member’s classes, subjects, timetable, and sessions before changing the category to Office Staff.');
  }
  return patch;
};

async function validatedParentStudents(req, data, existing) {
  const ids = data.studentIds ?? (existing?.studentIds || []);
  if (!Array.isArray(ids) || ids.some((id) => !mongoose.isValidObjectId(id))) throw new HttpError(400, 'Choose valid students for this parent.');
  const uniqueIds = [...new Set(ids.map(String))];
  if (uniqueIds.length !== ids.length) throw new HttpError(400, 'Choose each student only once.');
  if (!uniqueIds.length) throw new HttpError(400, 'Choose at least one student for this parent.');
  const students = uniqueIds.length ? await A.Student.find({ _id: { $in: uniqueIds }, schoolId: req.user.schoolId }).select('_id branchId name status').lean() : [];
  if (students.length !== uniqueIds.length) throw new HttpError(400, 'One or more selected students could not be found in this school.');
  const before = new Set((existing?.studentIds || []).map(String));
  // Alumni / TC issued students cannot be newly linked to a parent (already linked ones may stay).
  const left = students.find((st) => !before.has(String(st._id)) && st.status && st.status !== 'ACTIVE');
  if (left) throw new HttpError(400, `${left.name} is ${left.status === 'ALUMNI' ? 'an alumnus' : 'TC issued'} and cannot be linked to a parent.`);
  // A student belongs to one parent record only.
  const taken = await A.Parent.findOne({ schoolId: req.user.schoolId, studentIds: { $in: uniqueIds }, ...(existing?._id ? { _id: { $ne: existing._id } } : {}) }).select('name studentIds').lean();
  if (taken) {
    const clash = students.find((st) => (taken.studentIds || []).map(String).includes(String(st._id)));
    throw new HttpError(409, `${clash?.name || 'This student'} is already mapped to parent ${taken.name}. Remove the student from that parent first.`);
  }
  data.studentIds = uniqueIds;
  return students[0]?.branchId || existing?.branchId;
}

async function validateParentContact(req, data, existing) {
  const phone = String(data.phone ?? existing?.phone ?? '').trim();
  if (!phone) throw new HttpError(400, 'Parent mobile number is required.');
  data.phone = phone;
  const duplicate = await A.Parent.exists({ schoolId: req.user.schoolId, phone, ...(existing ? { _id: { $ne: existing._id } } : {}) });
  if (duplicate) throw new HttpError(409, 'A parent with this mobile number already exists. Edit that parent and add the student there.');
}
const parentBeforeCreate = async (req, data) => {
  await validateParentContact(req, data);
  return { data, branchId: await validatedParentStudents(req, data) };
};
const parentBeforeUpdate = async (req, patch, existing) => {
  if ('phone' in patch) await validateParentContact(req, patch, existing);
  if ('studentIds' in patch) await validatedParentStudents(req, patch, existing);
  const password = patch.password;
  delete patch.password;
  const user = existing.userId ? await User.findOne({ _id: existing.userId, schoolId: req.user.schoolId, role: 'PARENT' }) : null;
  if (password && !user) throw new HttpError(400, 'Create a parent login from User accounts before setting its password here.');
  if (user) {
    if ('email' in patch && String(patch.email).toLowerCase().trim() !== user.email) {
      const email = String(patch.email).toLowerCase().trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid parent username / email.');
      if (await User.exists({ email, _id: { $ne: user._id } })) throw new HttpError(409, 'This username / email is already registered.');
      user.email = email;
    }
    if ('name' in patch) user.name = patch.name;
    if (password) {
      if (String(password).length < 10) throw new HttpError(400, 'Password must be at least 10 characters.');
      user.password = password;
    }
    if (user.isModified()) await user.save();
  }
  return patch;
};
async function syncParentStudents(parent) {
  const nextIds = (parent.studentIds || []).map(String);
  await A.Student.updateMany({ schoolId: parent.schoolId, parentIds: parent._id, _id: { $nin: nextIds } }, { $pull: { parentIds: parent._id } });
  if (nextIds.length) await A.Student.updateMany({ schoolId: parent.schoolId, _id: { $in: nextIds } }, {
    $addToSet: { parentIds: parent._id },
    $set: { parentName: parent.name, parentPhone: parent.phone, parentOccupation: parent.occupation || '', guardianName: parent.guardianName || '' },
  });
}
const decorateParents = async (req, parents) => {
  if (!parents.length) return parents;
  const parentIds = parents.map((parent) => parent._id);
  const directIds = parents.flatMap((parent) => parent.studentIds || []);
  const students = await A.Student.find({
    ...await readFilter(req, 'students'),
    $or: [{ _id: { $in: directIds } }, { parentIds: { $in: parentIds } }],
  }).select('name admissionNo classId parentIds').lean();
  const classes = await A.ClassRoom.find({ _id: { $in: students.map((student) => student.classId) } }).select('name section').lean();
  const classById = new Map(classes.map((item) => [String(item._id), `${item.name}${item.section ? ` - ${item.section}` : ''}`]));
  return parents.map((parent) => {
    const linked = students.filter((student) => (parent.studentIds || []).some((id) => String(id) === String(student._id)) || (student.parentIds || []).some((id) => String(id) === String(parent._id)));
    return { ...parent, studentNames: linked.map((student) => `${student.name}${student.admissionNo ? ` (${student.admissionNo})` : ''} · ${classById.get(String(student.classId)) || 'Class not set'}`) };
  });
};

// ---- Fee invoices: only active students (not TC issued / alumni); remember the class for class-wise lists
async function invoiceBeforeCreate(req, data) {
  if (!mongoose.isValidObjectId(data.studentId)) throw new HttpError(400, 'Choose a student.');
  const st = await A.Student.findOne({ _id: data.studentId, schoolId: req.user.schoolId }).lean();
  if (!st) throw new HttpError(404, 'Student not found.');
  if (st.status !== 'ACTIVE') throw new HttpError(400, 'This student is no longer active (TC issued / alumni).');
  if (!isSchoolAdminRole(req.user) && String(st.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This student belongs to another branch.');
  if (!(Number(data.amount) > 0)) throw new HttpError(400, 'Amount must be greater than zero.');
  if (Number(data.discount) > Number(data.amount)) throw new HttpError(400, 'Discount cannot be more than the amount.');
  delete data.category; data.classId = st.classId;
  return { data, branchId: st.branchId };
}
async function invoiceAfterCreate(req, invoice) {
  const row = invoice.toObject ? invoice.toObject() : invoice;
  await scheduleFeeDueNotifications([row], req.user._id, { announce: true });
}
const invoiceAfterDelete = async (_req, invoice) => removeInvoiceNotifications(invoice.toObject ? invoice.toObject() : invoice);
async function invoiceAfterUpdate(req, invoice) {
  const row = invoice.toObject ? invoice.toObject() : invoice;
  await scheduleFeeDueNotifications([row], req.user._id);
}
async function portfolioBeforeCreate(req, data, expectedBranchId) {
  validateMediaFiles(data.mediaUrls, 'Portfolio certificates and photos');
  const branchId = req.user.role === 'TEACHER' ? req.user.branchId : expectedBranchId || req.body?.branchId;
  const student = mongoose.isValidObjectId(data.studentId)
    ? await A.Student.findOne({ _id: data.studentId, schoolId: req.user.schoolId, status: 'ACTIVE', ...(branchId ? { branchId } : {}) }).select('classId branchId').lean()
    : null;
  if (!student) throw new HttpError(404, 'Active student not found.');
  if (data.classId && String(data.classId) !== String(student.classId)) throw new HttpError(400, 'The selected student does not belong to this class.');
  data.classId = student.classId;
  return { data, branchId: student.branchId };
}
async function portfolioBeforeUpdate(req, patch, existing) {
  const merged = { ...existing, ...patch };
  const result = await portfolioBeforeCreate(req, merged, existing.branchId);
  return { ...patch, classId: result.data.classId };
}
async function feeStructureBeforeCreate(req, data, expectedBranchId) {
  const classIds = [...new Set((data.classIds || (data.classId ? [data.classId] : [])).map(String))];
  if (!classIds.length || classIds.some((id) => !mongoose.isValidObjectId(id))) throw new HttpError(400, 'Choose one or more classes for this fee structure.');
  const branchId = req.user.role === 'TEACHER' ? req.user.branchId : expectedBranchId || req.body?.branchId;
  const classes = await A.ClassRoom.find({ _id: { $in: classIds }, schoolId: req.user.schoolId, ...(branchId ? { branchId } : {}) }).select('_id branchId academicYearId').lean();
  if (classes.length !== classIds.length) throw new HttpError(404, 'One or more selected classes are outside your school or branch.');
  if (classes.some((item) => String(item.academicYearId) !== String(data.academicYearId))) throw new HttpError(400, 'All selected classes must belong to the chosen academic year.');
  if (new Set(classes.map((item) => String(item.branchId))).size !== 1) throw new HttpError(400, 'Select classes from the same branch.');
  data.classIds = classIds;
  data.classId = classIds[0];
  return { data, branchId: classes[0].branchId };
}
async function feeStructureBeforeUpdate(req, patch, existing) {
  if (patch.classIds === undefined && patch.classId === undefined && patch.academicYearId === undefined) return patch;
  const merged = { ...existing, ...patch };
  const result = await feeStructureBeforeCreate(req, merged, existing.branchId);
  return { ...patch, classIds: result.data.classIds, classId: result.data.classId };
}

async function timetableClass(req, classId) {
  if (!mongoose.isValidObjectId(classId)) throw new HttpError(404, 'Class not found.');
  const cls = await A.ClassRoom.findOne({ _id: classId, schoolId: req.user.schoolId, ...branchFilter(req) }).select('_id branchId name section').lean();
  if (!cls) throw new HttpError(404, 'Class not found.');
  if (['PARENT', 'STUDENT'].includes(req.user.role)) {
    const family = await loadFamily(req);
    if (!family.classIds.some((id) => String(id) === String(cls._id))) throw new HttpError(404, 'Class not found.');
  }
  return cls;
}
router.get('/timetable/class/:classId', authorize(...ALL), requireModule('TIMETABLE'), gate('view', ALL, 'TIMETABLE'), asyncHandler(async (req, res) => {
  const cls = await timetableClass(req, req.params.classId);
  const items = await O.Period.find({ schoolId: req.user.schoolId, branchId: cls.branchId, classId: cls._id }).sort({ day: 1, period: 1 }).lean();
  // Names for the app's day view (parents cannot list subjects / teachers): subject, and the period's teacher or else the subject's teacher.
  const subjects = await A.Subject.find({ schoolId: req.user.schoolId, _id: { $in: [...new Set(items.map((i) => String(i.subjectId)).filter((id) => mongoose.isValidObjectId(id)))] } }).select('name teacherId').lean();
  const subjectById = new Map(subjects.map((x) => [String(x._id), x]));
  const teacherIds = [...new Set([...items.map((i) => i.teacherId), ...subjects.map((x) => x.teacherId)].filter(Boolean).map(String))];
  const teachers = teacherIds.length ? await A.Teacher.find({ schoolId: req.user.schoolId, _id: { $in: teacherIds } }).select('name').lean() : [];
  const teacherName = new Map(teachers.map((t) => [String(t._id), t.name]));
  const named = items.map((i) => {
    const subj = subjectById.get(String(i.subjectId));
    return { ...i, subjectName: subj?.name || '', teacherName: teacherName.get(String(i.teacherId || subj?.teacherId || '')) || '' };
  });
  res.json({ success: true, data: { class: cls, items: named } });
}));
router.put('/timetable/class/:classId', authorize(...ADMIN), requireModule('TIMETABLE'), gate('edit', ADMIN, 'TIMETABLE'), asyncHandler(async (req, res) => {
  const cls = await timetableClass(req, req.params.classId);
  const entries = req.body?.items;
  if (!Array.isArray(entries) || entries.length > 84) throw new HttpError(400, 'Submit a valid timetable with no more than 12 periods per day.');
  const keys = new Set();
  const subjects = new Set(entries.map((item) => item.subjectId).filter(Boolean).map(String));
  const subjectRows = await A.Subject.find({ _id: { $in: [...subjects] }, schoolId: req.user.schoolId }).select('_id classId teacherId').lean();
  const subjectById = new Map(subjectRows.map((item) => [String(item._id), item]));
  const teachers = new Set(subjectRows.map((item) => item.teacherId).filter(Boolean).map(String));
  if (teachers.size) {
    const found = await A.Teacher.find({ _id: { $in: [...teachers] }, schoolId: req.user.schoolId, branchId: cls.branchId, staffCategory: { $ne: 'OFFICE_STAFF' } }).select('_id').lean();
    if (found.length !== teachers.size) throw new HttpError(400, 'A subject teacher does not belong to this class branch.');
  }
  const clean = entries.map((item) => {
    const day = Number(item.day), period = Number(item.period);
    if (!Number.isInteger(day) || day < 1 || day > 7 || !Number.isInteger(period) || period < 1 || period > 12) throw new HttpError(400, 'Each timetable item needs a weekday (1–7) and period (1–12).');
    const key = `${day}:${period}`;
    if (keys.has(key)) throw new HttpError(400, 'A weekday and period can only be listed once.');
    keys.add(key);
    const startTime = normalizeTime(item.startTime), endTime = normalizeTime(item.endTime);
    if (!item.subjectId || !subjectById.has(String(item.subjectId))) throw new HttpError(400, 'Choose a valid subject for every scheduled period.');
    const subject = subjectById.get(String(item.subjectId));
    if (subject.classId && String(subject.classId) !== String(cls._id)) throw new HttpError(400, 'A selected subject belongs to another class.');
    if (!startTime || !endTime || endTime <= startTime) throw new HttpError(400, 'Each period needs a valid start and end time; end must be later.');
    const teacherId = subject.teacherId || null;
    return { schoolId: req.user.schoolId, branchId: cls.branchId, classId: cls._id, day, period, startTime, endTime, subjectId: subject._id, teacherId, createdBy: req.user._id };
  });
  if (clean.length) await O.Period.bulkWrite(clean.map((item) => ({ updateOne: {
    filter: { schoolId: item.schoolId, branchId: item.branchId, classId: item.classId, day: item.day, period: item.period },
    update: { $set: item }, upsert: true,
  } })));
  const keep = clean.map(({ day, period }) => ({ day, period }));
  await O.Period.deleteMany({ schoolId: req.user.schoolId, branchId: cls.branchId, classId: cls._id, ...(keep.length ? { $nor: keep } : {}) });
  const items = await O.Period.find({ schoolId: req.user.schoolId, branchId: cls.branchId, classId: cls._id }).sort({ day: 1, period: 1 }).lean();
  res.json({ success: true, message: 'Class timetable saved.', data: { class: cls, items } });
}));

router.get('/transport-routes/:id/students', authorize(...T), requireModule('TRANSPORT'), gate('view', T, 'TRANSPORT'), asyncHandler(async (req, res) => {
  const route = await O.TransportRoute.findOne({ _id: req.params.id, ...branchFilter(req) }).select('_id name').lean();
  if (!route) throw new HttpError(404, 'Transport route not found.');
  const students = await A.Student.find({ schoolId: req.user.schoolId, transportRouteId: route._id, status: 'ACTIVE' }).select('name admissionNo classId parentName parentPhone').sort({ name: 1 }).lean();
  const classIds = [...new Set(students.map((student) => String(student.classId)))];
  const classes = await A.ClassRoom.find({ _id: { $in: classIds }, schoolId: req.user.schoolId }).select('name section').lean();
  const classById = new Map(classes.map((item) => [String(item._id), `${item.name}${item.section ? ` ${item.section}` : ''}`]));
  res.json({ success: true, data: { route, items: students.map((student) => ({ ...student, className: classById.get(String(student.classId)) || '' })) } });
}));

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
  if (isSchoolAdminRole(req.user)) {
    // sheet 27 Dec web #59: parents' own notices (fees, homework, bus, results, reached school …) are TARGETED to the family – not shown to the admin
    const schoolFilter = { $and: [{ source: { $nin: FEE_NOTIFICATION_SOURCES } }, { $or: [{ audience: { $ne: 'TARGETED' } }, { recipientUserIds: req.user._id }] }] };
    return req.query.unread === 'true' ? { $and: [schoolFilter, { readBy: { $ne: req.user._id } }] } : schoolFilter;
  }
  const now = new Date(), d0 = todayStart();
  return { $and: [
    { $or: [{ fromDate: null }, { fromDate: { $lte: now } }] },
    { $or: [{ toDate: null }, { toDate: { $gte: d0 } }] },
    ...(req.user.role === 'TEACHER' ? [{ $or: [{ audience: { $in: ['ALL', 'TEACHERS', 'CLASS'] } }, { audience: 'TARGETED', recipientUserIds: req.user._id }] }] : []),
    ...(req.query.unread === 'true' ? [{ readBy: { $ne: req.user._id } }] : []),
  ] };
}
router.patch('/notifications/:id/read', authorize(...ALL), requireModule('NOTIFICATIONS'), gate('view', ALL, 'NOTIFICATIONS'), asyncHandler(async (req, res) => {
  const extra = await notificationReadExtra(req);
  const filter = { $and: [{ _id: req.params.id }, await readFilter(req, 'notifications'), ...(extra ? [extra] : [])] };
  const item = await O.Notification.findOneAndUpdate(filter, { $addToSet: { readBy: req.user._id } }, { new: true }).select('_id readBy').lean();
  if (!item) throw new HttpError(404, 'Notification not found.');
  res.json({ success: true, data: { item } });
}));
// sheet 27 Dec web #62: opening the notifications marks everything this login can see as read (only for this login)
router.patch('/notifications/read-all', authorize(...ALL), requireModule('NOTIFICATIONS'), gate('view', ALL, 'NOTIFICATIONS'), asyncHandler(async (req, res) => {
  const extra = await notificationReadExtra(req);
  const filter = { $and: [await readFilter(req, 'notifications'), { readBy: { $ne: req.user._id } }, ...(extra ? [extra] : [])] };
  const r = await O.Notification.updateMany(filter, { $addToSet: { readBy: req.user._id } });
  res.json({ success: true, data: { marked: r.modifiedCount ?? r.nModified ?? 0, count: 0 } });
}));
router.get('/notifications/unread-count', authorize(...ALL), requireModule('NOTIFICATIONS'), gate('view', ALL, 'NOTIFICATIONS'), asyncHandler(async (req, res) => {
  const extra = await notificationReadExtra(req);
  const filter = { $and: [await readFilter(req, 'notifications'), { readBy: { $ne: req.user._id } }, ...(extra ? [extra] : [])] };
  const count = await O.Notification.countDocuments(filter);
  res.json({ success: true, data: { count } });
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
  if (!isSchoolAdminRole(req.user) && String(st.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This student belongs to another branch.');
  data.classId = st.classId;
  return { data, branchId: st.branchId };
}

const SESSION_DAYS = new Set(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']);
const validTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
async function validateExtraSession(req, data) {
  if (!['ACADEMIC', 'NON_ACADEMIC'].includes(data.category)) throw new HttpError(400, 'Choose an academic or non-academic session category.');
  const classIds = Array.isArray(data.classIds) ? [...new Set(data.classIds.map(String))] : [];
  const studentIds = Array.isArray(data.studentIds) ? [...new Set(data.studentIds.map(String))] : [];
  if (!classIds.length || classIds.some(id => !mongoose.isValidObjectId(id))) throw new HttpError(400, 'Choose at least one valid class or section.');
  if (!studentIds.length || studentIds.some(id => !mongoose.isValidObjectId(id))) throw new HttpError(400, 'Choose at least one student for the session.');
  const days = Array.isArray(data.daysOfWeek) ? [...new Set(data.daysOfWeek)] : [];
  if (!days.length || days.some(day => !SESSION_DAYS.has(day))) throw new HttpError(400, 'Choose one or more valid weekdays.');
  if (!validTime(data.startTime) || !validTime(data.endTime) || data.endTime <= data.startTime) throw new HttpError(400, 'Choose valid session start and end times.');
  const expectedDuration = (Number(data.endTime.slice(0, 2)) * 60 + Number(data.endTime.slice(3))) - (Number(data.startTime.slice(0, 2)) * 60 + Number(data.startTime.slice(3)));
  if (!Number.isInteger(Number(data.durationMinutes)) || Number(data.durationMinutes) !== expectedDuration) throw new HttpError(400, `Duration must match the selected time range (${expectedDuration} minutes).`);
  const classes = await A.ClassRoom.find({ _id: { $in: classIds }, ...branchFilter(req) }).select('_id branchId').lean();
  if (classes.length !== classIds.length) throw new HttpError(400, 'One or more selected classes could not be found in this school.');
  const branchIds = new Set(classes.map(cls => String(cls.branchId)));
  if (branchIds.size !== 1) throw new HttpError(400, 'All session classes must be in the same branch.');
  const branchId = classes[0].branchId;
  if (!mongoose.isValidObjectId(data.staffId)) throw new HttpError(400, 'Choose a teacher as the session in-charge.');
  const [students, staff] = await Promise.all([
    A.Student.find({ _id: { $in: studentIds }, schoolId: req.user.schoolId, branchId, status: { $in: ['ACTIVE', null] }, classId: { $in: classIds } }).select('_id').lean(),
    A.Teacher.findOne({ _id: data.staffId, schoolId: req.user.schoolId, branchId, staffCategory: { $ne: 'OFFICE_STAFF' } }).select('_id').lean(),
  ]);
  if (students.length !== studentIds.length) {   // name the students that cannot be added, so the user knows what to untick
    const okIds = new Set(students.map((x) => String(x._id)));
    const bad = await A.Student.find({ _id: { $in: studentIds.filter((id) => !okIds.has(id)) }, schoolId: req.user.schoolId }).select('name status').lean();
    const names = bad.map((x) => `${x.name}${x.status && x.status !== 'ACTIVE' ? ' (' + String(x.status).replace('_', ' ').toLowerCase() + ')' : ''}`).join(', ');
    throw new HttpError(400, `${names || 'Some selected students'} cannot be added: every student must be active and in one of the selected classes.`);
  }
  if (!staff) throw new HttpError(400, 'Choose an active teacher as the session in-charge.');
  if (!['ACTIVE', 'CANCELLED'].includes(data.status || 'ACTIVE')) throw new HttpError(400, 'Choose Active or Cancelled status.');
  return { ...data, classIds, studentIds, daysOfWeek: days, status: data.status || 'ACTIVE', branchId };
}
async function extraSessionBeforeCreate(req, data) {
  const validated = await validateExtraSession(req, data);
  const { branchId, ...clean } = validated;
  return { data: clean, branchId };
}
async function extraSessionBeforeUpdate(req, patch, existing) {
  const validated = await validateExtraSession(req, { ...existing, ...patch });
  for (const key of ['classIds', 'studentIds', 'daysOfWeek', 'status']) if (key in patch) patch[key] = validated[key];
  return patch;
}

function visitorBeforeCreate(req, data) {
  data.status ||= 'EXPECTED';
  if (!['EXPECTED', 'ON_CAMPUS', 'CHECKED_OUT'].includes(data.status)) throw new HttpError(400, 'Choose a valid visitor status.');
  if (data.entryAt && data.exitAt && new Date(data.exitAt) < new Date(data.entryAt)) throw new HttpError(400, 'Visitor exit time cannot be before entry time.');
  if (data.status === 'ON_CAMPUS' && !data.entryAt) data.entryAt = new Date();
  if (data.status === 'CHECKED_OUT' && !data.exitAt) data.exitAt = new Date();
  data.history = [{ action: data.status, at: new Date(), by: req.user._id, note: 'Visitor record created.' }];
  return { data };
}
function visitorBeforeUpdate(req, patch, existing) {
  const merged = { ...existing, ...patch };
  if (!['EXPECTED', 'ON_CAMPUS', 'CHECKED_OUT'].includes(merged.status)) throw new HttpError(400, 'Choose a valid visitor status.');
  if (merged.entryAt && merged.exitAt && new Date(merged.exitAt) < new Date(merged.entryAt)) throw new HttpError(400, 'Visitor exit time cannot be before entry time.');
  if (merged.status === 'ON_CAMPUS' && !merged.entryAt) patch.entryAt = new Date();
  if (merged.status === 'CHECKED_OUT' && !merged.exitAt) patch.exitAt = new Date();
  const changes = Object.keys(patch).filter(key => key !== 'history');
  if (changes.length) patch.history = [...(existing.history || []), { action: merged.status, at: new Date(), by: req.user._id, note: changes.join(', ') }];
  return patch;
}
// Maintenance: who can be given a job today — not Relieved, and not marked absent (or on leave) in today's staff attendance.
const todayIst = () => new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) + 'T00:00:00.000Z');
async function staffAbsentToday(schoolId, branchId) {
  const docs = await O.Attendance.find({ schoolId, ...(branchId ? { branchId } : {}), type: 'STAFF', date: todayIst() }).select('records').lean();
  return new Set(docs.flatMap((d) => (d.records || []).filter((r) => ['ABSENT', 'LEAVE'].includes(r.status)).map((r) => String(r.personId))));
}
async function checkAssignableStaff(req, staffId, branchId) {
  if (!mongoose.isValidObjectId(staffId)) throw new HttpError(400, 'Choose staff from this school branch.');
  const staff = await A.Teacher.findOne({ _id: staffId, schoolId: req.user.schoolId, ...(branchId ? { branchId } : {}) }).select('name employmentStatus').lean();
  if (!staff) throw new HttpError(400, 'Choose staff from this school branch.');
  if (staff.employmentStatus === 'RELIEVED') throw new HttpError(400, `${staff.name} is relieved and cannot be assigned.`);
  if ((await staffAbsentToday(req.user.schoolId, branchId)).has(String(staffId))) throw new HttpError(400, `${staff.name} is absent today and cannot be assigned.`);
}
// GET /school/maintenance/available-staff — the assignee list for the website and the app
const availableStaff = asyncHandler(async (req, res) => {
  const branchId = isSchoolAdminRole(req.user) ? (mongoose.isValidObjectId(req.query.branchId) ? req.query.branchId : null) : req.user.branchId;
  const [staff, absent] = await Promise.all([
    A.Teacher.find({ schoolId: req.user.schoolId, ...(branchId ? { branchId } : {}), employmentStatus: { $ne: 'RELIEVED' } }).select('name staffId staffCategory branchId').sort({ name: 1 }).lean(),
    staffAbsentToday(req.user.schoolId, branchId),
  ]);
  res.json({ success: true, data: { items: staff.filter((t) => !absent.has(String(t._id))) } });
});

async function maintenanceBeforeUpdate(req, patch, existing) {
  if (req.user.role === 'TEACHER') {
    const assigned = existing.assignedStaffId && String(existing.assignedStaffId);
    const profile = await A.Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id').lean();
    if (!assigned || !profile || assigned !== String(profile._id)) throw new HttpError(403, 'You can update maintenance requests assigned to you only.');
    if (Object.keys(patch).some(key => !['status', 'resolutionNotes', 'completedAt'].includes(key))) throw new HttpError(403, 'Assigned staff can update status and work notes only.');
  }
  const merged = { ...existing, ...patch };
  if (!['PENDING', 'IN_PROGRESS', 'COMPLETED'].includes(merged.status)) throw new HttpError(400, 'Choose a valid maintenance status.');
  if (!['CLASSROOM', 'WASHROOM', 'ELECTRICAL', 'PLUMBING', 'EQUIPMENT', 'OTHER'].includes(merged.category)) throw new HttpError(400, 'Choose a valid maintenance category.');
  if ('assignedStaffId' in patch && patch.assignedStaffId && String(patch.assignedStaffId) !== String(existing.assignedStaffId || '')) await checkAssignableStaff(req, patch.assignedStaffId, existing.branchId);
  if (merged.status === 'COMPLETED' && !merged.completedAt) patch.completedAt = new Date();
  if (merged.status !== 'COMPLETED' && 'status' in patch) patch.completedAt = null;
  const changes = Object.keys(patch).filter(key => key !== 'history');
  if (changes.length) patch.history = [...(existing.history || []), { status: merged.status, at: new Date(), by: req.user._id, note: 'resolutionNotes' in patch ? patch.resolutionNotes : changes.join(', ') }];
  return patch;
}
async function maintenanceBeforeCreate(req, data) {
  if (!['CLASSROOM', 'WASHROOM', 'ELECTRICAL', 'PLUMBING', 'EQUIPMENT', 'OTHER'].includes(data.category)) throw new HttpError(400, 'Choose a valid maintenance category.');
  data.status = 'PENDING';
  delete data.completedAt;
  const branchId = isSchoolAdminRole(req.user) ? req.body.branchId || req.user.branchId : req.user.branchId;
  if (data.assignedStaffId) await checkAssignableStaff(req, data.assignedStaffId, branchId);
  data.startDate = new Date();   // Start date = the day the request is created
  data.history = [{ status: data.status, at: new Date(), by: req.user._id, note: data.description }];
  return { data, branchId };
}

// ---- Bus live tracking (driver app, parents, admin live map) — before the generic CRUD routers
const TR = requireModule('TRANSPORT');
router.get('/transport/map-config', authorize(...ALL, 'DRIVER', 'ATTENDANT', TM), TR, TRK.mapConfig);
router.get('/transport/punctuality', authorize(...T, TM), TR, gate('view', [...T, TM], 'TRANSPORT'), TRK.punctualityReport);
router.get('/transport/driver', authorize('DRIVER'), TR, TRK.driverHome);
router.post('/transport/trips', authorize('DRIVER'), TR, TRK.startTrip);
router.post('/transport/trips/:id/locations', authorize('DRIVER'), TR, TRK.addLocations);
router.post('/transport/trips/:id/end', authorize('DRIVER', ...ADMIN, TM), TR, TRK.endTrip);
router.post('/transport/routes/:routeId/stop-location', authorize('DRIVER', ...ADMIN, TM), TR, TRK.saveStopLocation);
router.get('/transport/my-bus', authorize('PARENT', 'STUDENT'), TR, gate('view', ALL, 'TRANSPORT'), TRK.myBus);
router.get('/transport/live', authorize(...T, TM), TR, gate('view', [...T, TM], 'TRANSPORT'), TRK.liveBuses);
// trip workflow + students (driver), parent OK, settings, history, home locations, assignment history
router.post('/transport/trips/:id/action', authorize('DRIVER', ...ADMIN, TM), TR, TRK.tripAction);
router.get('/transport/trips/:id/students', authorize('DRIVER', 'ATTENDANT', ...T, TM), TR, TRK.tripStudents);
router.post('/transport/trips/:id/students/:sid', authorize('DRIVER', 'ATTENDANT', ...ADMIN, TM), TR, TRK.markTripStudent);
router.post('/transport/ack', authorize('PARENT', 'STUDENT'), TR, TRK.acknowledgeAlert);
router.get('/transport/settings', authorize(...T, TM), TR, TRK.getSettings);
router.put('/transport/settings', authorize(...ADMIN, TM), TR, TRK.saveSettings);
router.get('/transport/history', authorize(...T, TM), TR, gate('view', [...T, TM], 'TRANSPORT'), TRK.history);
router.get('/transport/my-locations', authorize('PARENT', 'STUDENT'), TR, TRK.myLocations);
router.put('/transport/my-locations/:studentId', authorize('PARENT'), TR, TRK.saveMyLocation);
router.get('/transport/student-locations', authorize(...T, TM), TR, gate('view', [...T, TM], 'TRANSPORT'), TRK.studentLocations);
router.put('/transport/student-locations/:studentId', authorize(...ADMIN, TM), TR, TRK.saveStudentLocation);
router.get('/transport/students/:studentId/history', authorize(...T, TM), TR, TRK.assignmentHistory);
// Transport Logistics add-on (module LOGISTICS, switched on per school by the Super Admin): modules/logistics.routes.js
router.use('/logistics', logisticsRouter);

// ---- Groups, low stock, transport invoices and certificate files (must come before the generic CRUD routers)
router.get('/groups', authorize(...T), requireModule('STUDENTS'), gate('view', T, 'STUDENTS'), G.listGroups);
router.post('/groups', authorize(...ADMIN), requireModule('STUDENTS'), gate('create', ADMIN, 'STUDENTS'), G.createGroup);
router.patch('/groups/:id', authorize(...ADMIN), requireModule('STUDENTS'), gate('edit', ADMIN, 'STUDENTS'), G.updateGroup);
router.delete('/groups/:id', authorize(...ADMIN), requireModule('STUDENTS'), gate('delete', ADMIN, 'STUDENTS'), G.deleteGroup);
router.get('/maintenance/available-staff', authorize(...T), requireModule('MAINTENANCE'), gate('view', T, 'MAINTENANCE'), availableStaff);
router.get('/inventory/low-stock', authorize(...T), requireModule('INVENTORY'), gate('view', T, 'INVENTORY'), C.lowStock);
router.post('/transport-routes/:id/invoices', authorize(...ADMIN), requireModule('TRANSPORT'), gate('edit', ADMIN, 'TRANSPORT'), C.generateTransportInvoices);
router.post('/fee-invoices/bulk', authorize(...ADMIN), requireModule('FEES'), gate('create', ADMIN, 'FEES'), C.createBulkInvoices);
// Online fee payment (Razorpay, money goes to the school's own account) – see controllers/payments.controller.js
const payers = ['PARENT', 'STUDENT', 'SCHOOL_ADMIN'];
router.get('/payment-settings', authorize(...ADMIN), PAY.readPaymentSettings);
router.put('/payment-settings', authorize(...ADMIN), PAY.savePaymentSettings);
router.get('/online-payments/available', authorize(...ALL), requireModule('FEES'), PAY.paymentAvailability);
router.get('/online-payments', authorize(...ADMIN), requireModule('FEES'), gate('view', ADMIN, 'FEES'), PAY.listFeePayments);
router.get('/online-payments/:id', authorize(...payers), requireModule('FEES'), PAY.feePaymentStatus);
router.post('/fee-invoices/:id/pay-online', authorize(...payers), requireModule('FEES'), gate('view', ALL, 'FEES'), PAY.createFeeOrder);
router.post('/fee-invoices/:id/pay-online/verify', authorize(...payers), requireModule('FEES'), PAY.verifyFeeOrder);
router.post('/fee-invoices/:id/pay-link', authorize(...payers), requireModule('FEES'), gate('view', ALL, 'FEES'), PAY.createFeeLink);
router.post('/fee-invoices/:id/report-payment', authorize('PARENT'), requireModule('FEES'), C.reportInvoicePayment);
router.patch('/fee-invoices/:id/payments/:paymentId/decision', authorize(...ADMIN), requireModule('FEES'), gate('edit', ADMIN, 'FEES'), C.decideInvoicePayment);
router.get('/fee-invoices', backfillInvoiceClass);
router.post('/certificates/bulk', authorize(...ADMIN), requireModule('CERTIFICATES'), gate('create', ADMIN, 'CERTIFICATES'), CE.bulkGenerate);
router.get('/certificates/design', authorize(...T), requireModule('CERTIFICATES'), gate('view', T, 'CERTIFICATES'), CE.readDesign);
router.put('/certificates/design', authorize(...ADMIN), requireModule('CERTIFICATES'), gate('edit', ADMIN, 'CERTIFICATES'), CE.saveDesign);
router.get('/certificates/bulk-pdf', authorize(...T), requireModule('CERTIFICATES'), gate('view', T, 'CERTIFICATES'), CE.bulkPdf);
router.get('/certificates/:id/pdf', authorize(...ALL), requireModule('CERTIFICATES'), gate('view', ALL, 'CERTIFICATES'), CE.certificatePdf);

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
// Live tracking fields: the driver login must be a DRIVER of this school; stop places must be real map points of this route's stops.
async function checkTracking(req, data, stops) {
  for (const k of ['morningStart', 'eveningStart']) if (k in data) {
    if (!data[k]) data[k] = '';
    else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(data[k]))) throw new HttpError(400, `${k === 'morningStart' ? 'Morning' : 'Evening'} start time must look like 07:15.`);
  }
  if ('runDays' in data && !['MON_SAT', 'MON_FRI', 'EVERY_DAY'].includes(data.runDays)) data.runDays = 'MON_SAT';
  // school gate place pinned on the website map (kept on the school, used by every route)
  if ('schoolLocation' in data) {
    const loc = data.schoolLocation; delete data.schoolLocation;
    if (loc && Number.isFinite(+loc.lat) && Number.isFinite(+loc.lng) && Math.abs(+loc.lat) <= 90 && Math.abs(+loc.lng) <= 180 && !(+loc.lat === 0 && +loc.lng === 0))
      await School.updateOne({ _id: req.user.schoolId }, { $set: { location: { lat: +(+loc.lat).toFixed(6), lng: +(+loc.lng).toFixed(6) } } });
  }
  if ('driverUserId' in data) {
    if (!data.driverUserId) data.driverUserId = null;
    else if (!mongoose.isValidObjectId(data.driverUserId) || !(await User.exists({ _id: data.driverUserId, schoolId: req.user.schoolId, role: 'DRIVER' }))) throw new HttpError(400, 'Choose a driver login (User accounts → role Driver).');
  }
  // Transport Logistics add-on: vehicle, attendant login and shift of the route
  if ('vehicleId' in data) {
    if (!data.vehicleId) data.vehicleId = null;
    else {
      const v = mongoose.isValidObjectId(data.vehicleId) ? await LG.Vehicle.findOne({ _id: data.vehicleId, schoolId: req.user.schoolId }).select('regNo status').lean() : null;
      if (!v) throw new HttpError(400, 'Choose a vehicle from Logistics → Vehicles.');
      if (v.status === 'INACTIVE') throw new HttpError(400, `Vehicle ${v.regNo} is inactive.`);
      data.vehicleNo = v.regNo;
    }
  }
  if ('attendantUserId' in data) {
    if (!data.attendantUserId) data.attendantUserId = null;
    else if (!mongoose.isValidObjectId(data.attendantUserId) || !(await User.exists({ _id: data.attendantUserId, schoolId: req.user.schoolId, role: 'ATTENDANT' }))) throw new HttpError(400, 'Choose an attendant login (User accounts → role Bus attendant).');
  }
  if ('shift' in data && !['MORNING', 'EVENING', 'BOTH'].includes(data.shift)) data.shift = 'BOTH';
  if ('stopPoints' in data) {
    const names = new Set((stops || []).map((x) => String(x).trim().toLowerCase()));
    data.stopPoints = (Array.isArray(data.stopPoints) ? data.stopPoints : [])
      .filter((p) => p && names.has(String(p.name || '').trim().toLowerCase()) && Number.isFinite(+p.lat) && Number.isFinite(+p.lng) && Math.abs(+p.lat) <= 90 && Math.abs(+p.lng) <= 180)
      .map((p) => ({ name: String(p.name).trim(), lat: +p.lat, lng: +p.lng,
        ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(String(p.pickupTime || '')) ? { pickupTime: p.pickupTime } : {}), ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(String(p.dropTime || '')) ? { dropTime: p.dropTime } : {}) }));
  }
}
const transportBeforeCreate = async (req, data) => {
  const billingType = transportFeeForType(data);
  await checkTracking(req, data, data.stops);
  return { data: { ...data, billingType } };
};
const transportBeforeUpdate = async (req, patch, existing) => {
  const merged = { ...existing, ...patch, billingType: patch.billingType || existing.billingType || 'MONTHLY' };
  transportFeeForType(merged);
  await checkTracking(req, patch, merged.stops);
  // a renamed / removed stop drops its saved place
  if ('stops' in patch && !('stopPoints' in patch)) { const p = { stopPoints: existing.stopPoints || [] }; await checkTracking(req, p, merged.stops); patch.stopPoints = p.stopPoints; }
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

// ---- List search helpers (sheet 24 Dec: class "9 std", leave by staff name, gate pass by student name)
const escRe = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "9 std", "9th standard", "class 9 A", "IX" -> class 9 (and section A). */
const classSearchExtra = async (req) => {
  const raw = String(req.query.q || '').toLowerCase().replace(/[-–/,.]/g, ' ');
  const roman = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12' };
  const words = raw.split(/\s+/).filter((w) => w && !['std', 'standard', 'class', 'grade', 'section', 'sec'].includes(w))
    .map((w) => w.replace(/^(\d+)(st|nd|rd|th)$/, '$1')).map((w) => roman[w] && !/^[a-z]$/.test(w) ? roman[w] : w);
  const out = [];
  // "9a" -> 9 + a
  const glued = words.length === 1 && words[0].match(/^(\d{1,2})([a-z])$/);
  const [name, section] = glued ? [glued[1], glued[2]] : words;
  // class names may be saved as "9", "9th", "Class 9", "IX Std" …
  const nameRe = /^\d+$/.test(name || '') ? `^\\s*(class|std|grade|standard)?\\s*${escRe(name)}(st|nd|rd|th)?\\s*(std|standard)?\\s*$` : `^${escRe(name || '')}$`;
  if (name) out.push(section ? { name: { $regex: nameRe, $options: 'i' }, section: { $regex: `^${escRe(section)}$`, $options: 'i' } } : { name: { $regex: nameRe, $options: 'i' } });
  for (const k of ['section', 'board', 'group']) out.push({ [k]: { $regex: escRe(req.query.q), $options: 'i' } });
  const teachers = await A.Teacher.find({ schoolId: req.user.schoolId, name: { $regex: escRe(req.query.q), $options: 'i' } }).select('_id').lean();
  if (teachers.length) out.push({ classTeacherId: { $in: teachers.map((t) => t._id) } });
  return out;
};
/** Search records by the student's name / admission number (gate passes, certificates …). */
const studentNameSearch = (key = 'studentId') => async (req, regex) => {
  const students = await A.Student.find({ schoolId: req.user.schoolId, $or: [{ name: { $regex: regex, $options: 'i' } }, { admissionNo: { $regex: regex, $options: 'i' } }] }).select('_id').limit(500).lean();
  return students.length ? [{ [key]: { $in: students.map((x) => x._id) } }] : [];
};
/** Leaves: search by the staff / student name (also older leaves saved without applicantName). */
const leaveSearchExtra = async (req, regex) => {
  const [staff, students] = await Promise.all([
    A.Teacher.find({ schoolId: req.user.schoolId, $or: [{ name: { $regex: regex, $options: 'i' } }, { staffId: { $regex: regex, $options: 'i' } }] }).select('_id').limit(500).lean(),
    A.Student.find({ schoolId: req.user.schoolId, $or: [{ name: { $regex: regex, $options: 'i' } }, { admissionNo: { $regex: regex, $options: 'i' } }] }).select('_id').limit(500).lean()]);
  const ids = [...staff, ...students].map((x) => x._id);
  return [{ applicantName: { $regex: regex, $options: 'i' } }, { leaveType: { $regex: `^${regex}`, $options: 'i' } }, ...(ids.length ? [{ applicantId: { $in: ids } }, { applicantId: { $in: ids.map(String) } }] : [])];
};
const classReadExtra = async (req) => {
  if (req.user.role !== 'TEACHER') return null;
  const classIds = await teacherClassIds(req);
  return classIds === null ? null : { _id: { $in: classIds } };
};

const studentReadExtra = async (req) => {
  const notRejected = { status: { $ne: 'REJECTED' } };
  if (req.user.role === 'TEACHER') {
    const classIds = await teacherClassIds(req);
    if (classIds === null) return notRejected;
    return { $and: [notRejected, { classId: { $in: classIds } }] };
  }
  if (req.user.role === 'PARENT' || req.user.role === 'STUDENT') {
    const family = await loadFamily(req);
    return { $and: [notRejected, { _id: { $in: family?.studentIds || [] } }] };
  }
  return notRejected;
};

const parentReadExtra = async (req) => {
  // ?studentClassId= : parents whose child is in that class (class-wise Parents list on the website and the app)
  const byClass = mongoose.isValidObjectId(req.query.studentClassId) ? String(req.query.studentClassId) : null;
  let classIds = req.user.role === 'TEACHER' ? await teacherClassIds(req) : null;
  if (byClass) classIds = classIds === null ? [byClass] : classIds.filter((id) => String(id) === byClass);
  if (classIds === null) return null;
  const students = await A.Student.find({ schoolId: req.user.schoolId, status: 'ACTIVE', classId: { $in: classIds } }).select('_id').lean();
  const parents = await A.Parent.find({ schoolId: req.user.schoolId, studentIds: { $in: students.map((student) => student._id) } }).select('_id').lean();
  return { _id: { $in: parents.map((parent) => parent._id) } };
};

router.get('/students/promotion-eligibility', authorize(...ADMIN), requireModule('STUDENTS'), gate('edit', ADMIN, 'STUDENTS'), requireModule('EXAMS'), gate('view', ADMIN, 'EXAMS'), asyncHandler(async (req, res) => {
  const { sourceClassId, examId, minimumPercentage = '0', allowMissingMarks = 'false' } = req.query;
  if (!['true', 'false'].includes(allowMissingMarks)) throw new HttpError(400, 'Choose whether missing marks are allowed.');
  const data = await EX.promotionEligibility(req, examId, sourceClassId, { minimumPercentage, allowMissingMarks: allowMissingMarks === 'true' });
  res.json({ success: true, data });
}));

router.post('/students/promote', authorize(...ADMIN), requireModule('STUDENTS'), gate('edit', ADMIN, 'STUDENTS'), requireModule('EXAMS'), gate('view', ADMIN, 'EXAMS'), asyncHandler(async (req, res) => {
  const { sourceClassId, destinationClassId, studentIds, examId, allowMissingMarks, minimumPercentage, overriddenStudentIds = [], overrideReason = '' } = req.body || {};
  if (!mongoose.isValidObjectId(sourceClassId) || !mongoose.isValidObjectId(destinationClassId)
    || new mongoose.Types.ObjectId(sourceClassId).equals(new mongoose.Types.ObjectId(destinationClassId))) {
    throw new HttpError(400, 'Choose a valid source class and a different destination class.');
  }
  if (!Array.isArray(studentIds) || !studentIds.length || studentIds.length > 1000
    || studentIds.some(id => !mongoose.isValidObjectId(id))
    || new Set(studentIds.map(String)).size !== studentIds.length) {
    throw new HttpError(400, 'Select between 1 and 1000 unique students to promote.');
  }
  if (!Array.isArray(overriddenStudentIds) || overriddenStudentIds.some(id => !mongoose.isValidObjectId(id))
    || new Set(overriddenStudentIds.map(String)).size !== overriddenStudentIds.length) {
    throw new HttpError(400, 'Invalid eligibility override list.');
  }
  if (overriddenStudentIds.length && !String(overrideReason).trim()) throw new HttpError(400, 'Add a reason for overriding promotion eligibility.');
  const eligibility = await EX.promotionEligibility(req, examId, sourceClassId, { allowMissingMarks, minimumPercentage });
  const eligibleIds = new Set(eligibility.students.filter(student => student.eligible).map(student => String(student.studentId)));
  const ineligibleIds = new Set(eligibility.students.filter(student => !student.eligible).map(student => String(student.studentId)));
  if (overriddenStudentIds.some(id => !ineligibleIds.has(String(id)))) throw new HttpError(400, 'Only students who fail the selected eligibility rules can be overridden.');
  if (overriddenStudentIds.some(id => !studentIds.some(studentId => String(studentId) === String(id)))) {
    throw new HttpError(400, 'Every eligibility override must also be selected for promotion.');
  }
  const allowedIds = new Set([...eligibleIds, ...overriddenStudentIds.map(String)]);
  if (studentIds.some(id => !allowedIds.has(String(id)))) {
    throw new HttpError(400, 'Selected students must meet the promotion rules or be explicitly overridden.');
  }
  const [source, destination] = await Promise.all([
    A.ClassRoom.findOne({ _id: sourceClassId, schoolId: req.user.schoolId }).lean(),
    A.ClassRoom.findOne({ _id: destinationClassId, schoolId: req.user.schoolId }).lean(),
  ]);
  if (!source || !destination) throw new HttpError(404, 'The selected class was not found in this school.');
  if (String(source.branchId) !== String(destination.branchId) || source.board !== destination.board) {
    throw new HttpError(400, 'Students can only be promoted to a class on the same branch and board.');
  }
  if (String(source.academicYearId) === String(destination.academicYearId)) {
    throw new HttpError(400, 'Choose a destination class from a later academic year.');
  }
  const [sourceYear, destinationYear] = await Promise.all([
    A.AcademicYear.findOne({ _id: source.academicYearId, schoolId: req.user.schoolId }).select('startDate name').lean(),
    A.AcademicYear.findOne({ _id: destination.academicYearId, schoolId: req.user.schoolId }).select('startDate name').lean(),
  ]);
  if (!sourceYear || !destinationYear || new Date(destinationYear.startDate) <= new Date(sourceYear.startDate)) {
    throw new HttpError(400, 'The destination academic year must start after the source academic year.');
  }
  const eligible = await A.Student.countDocuments({
    _id: { $in: studentIds }, schoolId: req.user.schoolId, branchId: source.branchId,
    classId: source._id, status: 'ACTIVE',
  });
  if (eligible !== studentIds.length) {
    throw new HttpError(409, 'One or more selected students are no longer active in the source class. Refresh the list and try again.');
  }
  const result = await A.Student.updateMany({
    _id: { $in: studentIds }, schoolId: req.user.schoolId, branchId: source.branchId,
    classId: source._id, status: 'ACTIVE',
  }, { $set: { classId: destination._id }, $unset: { rollNo: 1 } });
  if (result.modifiedCount !== studentIds.length) {
    throw new HttpError(409, 'Some students could not be promoted because their records changed. Refresh the class list and check the students.');
  }
  res.json({ success: true, message: `${result.modifiedCount} student(s) promoted to ${destination.name}${destination.section ? ` ${destination.section}` : ''} for ${destinationYear.name}${overriddenStudentIds.length ? `, including ${overriddenStudentIds.length} eligibility override(s)` : ''}.`, data: { promoted: result.modifiedCount, overridden: overriddenStudentIds.length } });
}));

router.post('/students/mark-leaving', authorize(...ADMIN), requireModule('STUDENTS'), gate('edit', ADMIN, 'STUDENTS'), asyncHandler(async (req, res) => {
  const { sourceClassId, studentIds } = req.body || {};
  if (!mongoose.isValidObjectId(sourceClassId)) throw new HttpError(400, 'Choose a valid source class.');
  if (!Array.isArray(studentIds) || !studentIds.length || studentIds.length > 1000
    || studentIds.some(id => !mongoose.isValidObjectId(id))
    || new Set(studentIds.map(String)).size !== studentIds.length) {
    throw new HttpError(400, 'Select between 1 and 1000 unique students to mark as leaving.');
  }
  const source = await A.ClassRoom.findOne({ _id: sourceClassId, schoolId: req.user.schoolId }).select('_id branchId').lean();
  if (!source) throw new HttpError(404, 'The selected source class was not found in this school.');
  const eligible = await A.Student.countDocuments({
    _id: { $in: studentIds }, schoolId: req.user.schoolId, branchId: source.branchId,
    classId: source._id, status: 'ACTIVE',
  });
  if (eligible !== studentIds.length) {
    throw new HttpError(409, 'One or more selected students are no longer active in the source class. Refresh the list and try again.');
  }
  const result = await A.Student.updateMany({
    _id: { $in: studentIds }, schoolId: req.user.schoolId, branchId: source.branchId,
    classId: source._id, status: 'ACTIVE',
  }, { $set: { status: 'TC_ISSUED' } });
  if (result.modifiedCount !== studentIds.length) {
    throw new HttpError(409, 'Some student records changed before they could be marked as leaving. Refresh the class list and check the students.');
  }
  res.json({ success: true, message: `${result.modifiedCount} student(s) marked as TC issued and excluded from active student lists.`, data: { markedLeaving: result.modifiedCount } });
}));

const defs = [
  ['academic-years', A.AcademicYear, 'ACADEMIC_YEAR', f('name', 'startDate', 'endDate', 'isCurrent')],
  // Sheet 24 Dec #34: Classes follow their own User roles row (CLASSES); its View or Students View can read the list (class dropdowns)
  ['classes', A.ClassRoom, 'CLASSES', f('name', 'section', 'board', 'academicYearId', 'classTeacherId', 'capacity', 'group'), { beforeCreate: classBeforeCreate, beforeUpdate: classBeforeUpdate, readExtra: classReadExtra, searchFields: ['name'], searchExtra: classSearchExtra, viewAlso: 'STUDENTS' }],
  ['subjects', A.Subject, 'STUDENTS', f('name', 'code', 'classId', 'teacherId', 'maxMarks'), { beforeCreate: subjectBeforeCreate, beforeUpdate: subjectBeforeUpdate }],
  ['students', A.Student, 'STUDENTS', f('admissionNo', 'name', 'parentName', 'parentOccupation', 'guardianName', 'parentPhone', 'dob', 'gender', 'classId', 'rollNo', 'status', 'address', 'bloodGroup', 'photoUrl', 'transportRouteId', 'transportStop', 'transportDropStop', 'transportRequired', 'transportFeeApplicable', 'transportFeeAmount', 'transportStatus', 'apaarId', 'penNo', 'aadhaarLast4', 'motherName', 'fatherName', 'socialCategory', 'religion', 'motherTongue', 'cwsn', 'disabilityType', 'bpl', 'minority', 'nationality', 'admissionDate', 'previousSchool'), { writeRoles: ['SCHOOL_ADMIN', 'TEACHER'], updateRoles: ['SCHOOL_ADMIN', 'TEACHER'], deleteRoles: ['SCHOOL_ADMIN', 'TEACHER'], readRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], searchFields: ['name', 'admissionNo', 'parentName', 'parentPhone'], beforeCreate: studentBeforeCreate, beforeUpdate: studentBeforeUpdate, afterCreate: async (req, student) => { await syncStudentParent(student); await TRK.recordAssignment(req, student, null); }, afterUpdate: async (req, student, existing) => { await syncStudentParent(student, existing); await TRK.recordAssignment(req, student, existing); }, readExtra: studentReadExtra }],
  ['teachers', A.Teacher, 'TEACHERS', f('name', 'staffId', 'staffCategory', 'photoUrl', 'phone', 'email', 'qualification', 'joiningDate', 'experienceYears', 'previousInstitutionCertificates', 'guardianName', 'guardianPhone', 'maritalStatus', 'employmentStatus', 'noticePeriodDays', 'basicSalary', 'salaryAllowances', 'salaryDeductions', 'userId', 'hra', 'da', 'pfApplicable', 'esiApplicable', 'professionalTax', 'tdsMonthly', 'bankName', 'bankAccountNo', 'ifsc', 'pan', 'uan', 'esiNo', 'showOnWebsite', 'websiteRole', 'websiteOrder'), { searchFields: ['name', 'staffId'], beforeCreate: teacherBeforeCreate, beforeUpdate: teacherBeforeUpdate }],
  ['parents', A.Parent, 'PARENTS', f('name', 'phone', 'email', 'password', 'occupation', 'guardianName', 'studentIds', 'userId'), {
    searchFields: ['name', 'phone'], beforeCreate: parentBeforeCreate, afterCreate: (_req, parent) => syncParentStudents(parent),
    beforeUpdate: parentBeforeUpdate, afterUpdate: (_req, parent) => syncParentStudents(parent),
    decorateItems: decorateParents, readExtra: parentReadExtra,
  }],
  ['admissions', A.Admission, 'ADMISSIONS', f('applicantName', 'photoUrl', 'dob', 'appliedClass', 'appliedGroup', 'parentName', 'parentOccupation', 'guardianName', 'phone', 'source', 'status', 'enrollAdmissionNo', 'enrollClassId'), { searchFields: ['applicantName', 'phone', 'parentName'], beforeCreate: admissionBeforeCreate, beforeUpdate: admissionBeforeUpdate, afterUpdate: admissionAfterUpdate, afterDelete: admissionAfterDelete }],
  ['homework', O.Homework, 'HOMEWORK', f('classId', 'subjectId', 'assignedTeacherId', 'title', 'description', 'dueDate', 'attachments'), { writeRoles: T, readRoles: ALL, searchFields: ['title'], decorateItems: homeworkNames, beforeCreate: homeworkBeforeCreate, afterCreate: homeworkAfterCreate, beforeUpdate: homeworkBeforeUpdate, afterUpdate: homeworkAfterUpdate, afterDelete: homeworkAfterDelete }],
  ['daily-activities', O.DailyActivity, 'DAILY_ACTIVITIES', f('classId', 'date', 'title', 'notes', 'mediaUrls'), { writeRoles: T, readRoles: ALL, searchFields: ['title'] }],
  ['leaves', O.Leave, 'LEAVE', f('applicantType', 'applicantId', 'leaveType', 'fromDate', 'toDate', 'fromTime', 'toTime', 'durationHours', 'reason', 'classId', 'academicYearId'), { writeRoles: ['TEACHER', 'PARENT', 'STUDENT'], updateRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], deleteRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], readRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], searchFields: ['reason', 'applicantName'], searchExtra: leaveSearchExtra, beforeCreate: leaveBeforeCreate, beforeUpdate: leaveBeforeUpdate, beforeDelete: leaveBeforeDelete, afterCreate: leaveAfterCreate, readExtra: leaveReadExtra }],
  ['exams', O.Exam, 'EXAMS', f('name', 'classId', 'classIds', 'academicYearId', 'term', 'startDate', 'endDate', 'schedule'), { readRoles: ALL, beforeCreate: examBeforeCreate, beforeUpdate: examBeforeUpdate, beforeDelete: examBeforeDelete, decorateItems: examsForViewer }],
  ['fee-structures', O.FeeStructure, 'FEES', f('name', 'classId', 'classIds', 'academicYearId', 'components'), { beforeCreate: feeStructureBeforeCreate, beforeUpdate: feeStructureBeforeUpdate }],
  ['fee-invoices', O.FeeInvoice, 'FEES', f('studentId', 'title', 'amount', 'discount', 'dueDate', 'classId', 'category'), {
    readRoles: ALL, searchFields: ['title'], beforeCreate: invoiceBeforeCreate, afterCreate: invoiceAfterCreate, afterUpdate: invoiceAfterUpdate, afterDelete: invoiceAfterDelete,
    searchExtra: async (req, regex) => {
      const students = await A.Student.find({
        ...await readFilter(req, 'students'),
        $or: [{ name: { $regex: regex, $options: 'i' } }, { admissionNo: { $regex: regex, $options: 'i' } }],
      }).select('_id').lean();
      return students.length ? [{ studentId: { $in: students.map(student => student._id) } }] : [];
    },
  }],
  ['timetable', O.Period, 'TIMETABLE', f('classId', 'day', 'period', 'startTime', 'endTime', 'subjectId', 'teacherId'), { readRoles: ALL, searchFields: ['startTime'], beforeCreate: periodBeforeCreate }],
  ['transport-routes', O.TransportRoute, 'TRANSPORT', f('name', 'vehicleNo', 'driverName', 'driverPhone', 'stops', 'billingType', 'monthlyFee', 'termFee', 'driverUserId', 'stopPoints', 'schoolLocation', 'morningStart', 'eveningStart', 'runDays', 'routeNumber', 'startPoint', 'endPoint', 'distanceKm', 'durationMin', 'status', 'startWorkflow', 'vehicleId', 'attendantUserId', 'shift', 'academicYearId'), { readRoles: [...ALL, 'TRANSPORT_MANAGER'], writeRoles: LG_LM, deleteRoles: ['SCHOOL_ADMIN'], beforeCreate: transportBeforeCreate, beforeUpdate: transportBeforeUpdate, decorateItems: addTransportFeeSummaries }],
  ['payroll', O.Payroll, 'PAYROLL', f('basic', 'hra', 'da', 'otherAllowances', 'allowances', 'deductions', 'lopDays', 'pt', 'tds', 'status'), { readRoles: T, searchFields: ['month', 'teacherName', 'staffId'], readExtra: async (req) => {
    if (isSchoolAdminRole(req.user)) return null;
    const teacher = await A.Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id').lean();
    return teacher ? { teacherId: teacher._id } : { _id: { $exists: false } };
  }, beforeUpdate: FT.payrollBeforeUpdate }], // teachers can read their own payroll rows only
  ['inventory', O.InventoryItem, 'INVENTORY', f('name', 'category', 'quantity', 'minStock', 'unit'), { searchFields: ['name', 'category'] }],
  ['events', O.Event, 'EVENTS', f('name', 'type', 'date', 'endDate', 'classIds', 'participatingSchool', 'description', 'gallery'), { readRoles: ALL,
    beforeCreate: eventBeforeCreate, beforeUpdate: eventBeforeUpdate }],
  ['certificates', O.Certificate, 'CERTIFICATES', f('studentId', 'type', 'serialNo', 'issuedOn', 'remark', 'data'), { readRoles: ALL, searchFields: ['serialNo'], beforeCreate: CE.certificateBeforeCreate, decorateItems: certificateNames }],
  ['portfolio', O.Portfolio, 'PORTFOLIO', f('studentId', 'classId', 'category', 'title', 'description', 'mediaUrls', 'date', 'participatingSchool'), { writeRoles: T, readRoles: ALL, searchFields: ['title'], beforeCreate: portfolioBeforeCreate, beforeUpdate: portfolioBeforeUpdate }],
  ['notifications', O.Notification, 'NOTIFICATIONS', f('title', 'body', 'audience', 'classId', 'fromDate', 'toDate'), { readRoles: ALL, searchFields: ['title'], beforeCreate: notificationBeforeCreate, beforeUpdate: notificationBeforeUpdate, readExtra: notificationReadExtra }],
  ['meetings', O.Meeting, 'MEETINGS', f('title', 'scheduledAt', 'link', 'audience'), { readRoles: ALL, searchFields: ['title'], beforeCreate: meetingBeforeCreate, afterCreate: meetingAfterCreate, beforeUpdate: meetingBeforeUpdate }],
  ['extra-curricular', O.ExtraCurricular, 'EXTRA_CURRICULAR', f('studentId', 'activity', 'category', 'level', 'position', 'achievement', 'date', 'remarks', 'participatingSchool'), { writeRoles: T, readRoles: ALL, searchFields: ['activity', 'achievement', 'position'], beforeCreate: extraBeforeCreate }],
  ['extra-sessions', O.ExtraSession, 'EXTRA_SESSIONS', f('category', 'name', 'classIds', 'studentIds', 'staffId', 'daysOfWeek', 'startTime', 'endTime', 'durationMinutes', 'status'), { readRoles: T, searchFields: ['name'], beforeCreate: extraSessionBeforeCreate, beforeUpdate: extraSessionBeforeUpdate }],
  ['visitors', O.Visitor, 'VISITORS', f('name', 'phone', 'purpose', 'personToVisit', 'visitedStaffId', 'entryAt', 'exitAt', 'status'), { readRoles: ADMIN, searchFields: ['name', 'phone', 'personToVisit'], beforeCreate: visitorBeforeCreate, beforeUpdate: visitorBeforeUpdate }],
  ['gate-passes', O.GatePass, 'GATE_PASSES', f('studentId', 'classId', 'reason', 'requestedAt', 'exitAt', 'returnAt'), { readRoles: ADMIN, searchFields: ['reason'], searchExtra: studentNameSearch(), beforeCreate: async (req, data) => {
    if (!mongoose.isValidObjectId(data.studentId)) throw new HttpError(400, 'Choose a valid student.');
    const student = await A.Student.findOne({ _id: data.studentId, ...branchFilter(req), status: 'ACTIVE' }).select('_id branchId classId').lean();
    if (!student) throw new HttpError(404, 'Active student not found in this school branch.');
    if (data.classId && String(data.classId) !== String(student.classId)) throw new HttpError(400, 'This student is not in the selected class.');
    data.classId = student.classId; // saved with the pass so passes can be listed class-wise
    data.status = 'PENDING'; data.requestedAt ||= new Date();
    return { data, branchId: student.branchId };
  } }],
  ['maintenance', O.MaintenanceRequest, 'MAINTENANCE', f('location', 'category', 'description', 'assignedStaffId', 'status', 'resolutionNotes', 'completedAt'), { readRoles: T, updateRoles: T, searchFields: ['location', 'category', 'description'], beforeCreate: maintenanceBeforeCreate, beforeUpdate: maintenanceBeforeUpdate }],
];
for (const [path, Model, moduleKey, fields, opts = {}] of defs) router.use(`/${path}`, crudRouter({ Model, moduleKey, path, fields, ...opts }));
export default router;
