// Examinations: marks sheet, marks entry, results (with names), parent results list, report card PDFs.
import mongoose from 'mongoose';
import { sessionsOf } from '../utils/attendance.js';
import { AcademicYear, ClassRoom, Parent, Student, Subject } from '../models/academic.models.js';
import { Attendance, Exam, Mark, Notification } from '../models/ops.models.js';
import School from '../models/School.js';
import ReportCardDesign from '../models/ReportCardDesign.js';
import { ExamRemark, ReportCardAcknowledgement } from '../models/exam-extra.models.js';
import { generateJson } from '../ai/provider.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { gradeFor, percentage, gradeScale } from '../utils/grading.js';
import { isFamily, loadFamily, ownsStudent } from '../utils/family.js';
import { buildReportCardPdf } from '../utils/reportCardPdf.js';
import { teacherProfile } from '../utils/teacherScope.js';

const quiet = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
const isId = (v) => mongoose.isValidObjectId(v);
const rollKey = (s) => { const n = parseInt(s.rollNo, 10); return [Number.isFinite(n) ? n : 1e9, String(s.rollNo || ''), String(s.name || '')]; };
const byRoll = (a, b) => { const x = rollKey(a), y = rollKey(b); return x[0] - y[0] || x[1].localeCompare(y[1]) || x[2].localeCompare(y[2]); };
const className = (c) => (c ? `${c.name}${c.section ? ' ' + c.section : ''}` : '');
const passMarkOf = (slot) => slot.passMarks ?? Math.ceil((slot.maxMarks || 0) * 0.35);
const classIdsOf = (exam) => exam.classIds?.length ? exam.classIds : exam.classId ? [exam.classId] : [];

async function classIdFor(req, exam) {
  const ids = classIdsOf(exam);
  const requested = req.query.classId || req.body?.classId;
  if (requested && !ids.some((id) => String(id) === String(requested))) throw new HttpError(400, 'Choose a class included in this exam.');
  if (isFamily(req)) {
    const family = await loadFamily(req);
    const classId = requested || ids.find((id) => family.classIds.some((familyId) => String(familyId) === String(id)));
    if (!classId || !family.classIds.some((id) => String(id) === String(classId))) throw new HttpError(404, 'Exam not found.');
    return classId;
  }
  return requested || ids[0];
}

async function examClasses(exam, req) {
  let ids = classIdsOf(exam);
  if (req && isFamily(req)) {
    const family = await loadFamily(req);
    ids = ids.filter((id) => family.classIds.some((familyId) => String(familyId) === String(id)));
  }
  const classes = await ClassRoom.find({ _id: { $in: ids }, schoolId: exam.schoolId }).select('_id name section').lean();
  const byId = new Map(classes.map((item) => [String(item._id), item]));
  return ids.map((id) => byId.get(String(id))).filter(Boolean);
}

async function loadExam(req, id) {
  if (!isId(id)) throw new HttpError(404, 'Exam not found.');
  const exam = await Exam.findOne({ _id: id, schoolId: req.user.schoolId, ...(isFamily(req) ? {} : branchFilter(req)) }).lean();
  if (!exam) throw new HttpError(404, 'Exam not found.');
  if (isFamily(req)) {
    const fam = await loadFamily(req);
    if (!classIdsOf(exam).some((c) => fam.classIds.some((id) => String(id) === String(c)))) throw new HttpError(404, 'Exam not found.');
    if (!exam.published) throw new HttpError(403, 'Results are not published yet.');
  }
  return exam;
}

/** Everything needed to show results: class, subjects, students and computed rows (ranked). */
async function compute(exam, classId = classIdsOf(exam)[0]) {
  const [cls, subjects, marks] = await Promise.all([
    ClassRoom.findOne({ _id: classId, schoolId: exam.schoolId }).lean(),
    Subject.find({ schoolId: exam.schoolId, _id: { $in: (exam.schedule || []).map((s) => s.subjectId) } }).select('name').lean(),
    Mark.find({ examId: exam._id }).lean(),
  ]);
  const markedStudentIds = [...new Set(marks.map(mark => String(mark.studentId)))];
  const students = await Student.find({
    schoolId: exam.schoolId,
    $or: [
      { classId, status: 'ACTIVE' },
      ...(markedStudentIds.length ? [{ _id: { $in: markedStudentIds } }] : []),
    ],
  }).select('name rollNo admissionNo').lean();
  const subjName = new Map(subjects.map((s) => [String(s._id), s.name]));
  const schedule = (exam.schedule || []).map((s) => ({ subjectId: s.subjectId, subject: subjName.get(String(s.subjectId)) || 'Subject', date: s.date, startTime: s.startTime, endTime: s.endTime, maxMarks: s.maxMarks || 0, passMarks: passMarkOf(s) }));
  const slot = new Map(schedule.map((s) => [String(s.subjectId), s]));
  const byStudent = new Map();
  for (const m of marks) { if (!slot.has(String(m.subjectId))) continue; (byStudent.get(String(m.studentId)) || byStudent.set(String(m.studentId), []).get(String(m.studentId))).push(m); }
  const board = cls?.board || 'STATE';
  const rows = students.sort(byRoll).map((st) => {
    const mine = new Map((byStudent.get(String(st._id)) || []).map((m) => [String(m.subjectId), m]));
    let total = 0, max = 0, passed = true, entered = 0;
    const subjects = schedule.map((s) => {
      const m = mine.get(String(s.subjectId));
      if (!m) { passed = false; max += s.maxMarks; return { subjectId: s.subjectId, subject: s.subject, maxMarks: s.maxMarks, passMarks: s.passMarks, marks: null, absent: false, grade: '-', pass: false }; }
      entered++;
      const pass = !m.absent && m.marks >= s.passMarks;
      total += m.absent ? 0 : m.marks; max += s.maxMarks; passed &&= pass;
      return { subjectId: s.subjectId, subject: s.subject, maxMarks: s.maxMarks, passMarks: s.passMarks, marks: m.absent ? null : m.marks, absent: !!m.absent, grade: m.absent ? 'AB' : gradeFor(board, m.marks, s.maxMarks), pass };
    });
    const complete = entered === schedule.length && schedule.length > 0;
    return { studentId: st._id, name: st.name, rollNo: st.rollNo || '', admissionNo: st.admissionNo, subjects, total, max, percentage: +percentage(total, max).toFixed(2), grade: entered ? gradeFor(board, total, max) : '-', result: !entered ? 'PENDING' : !complete ? 'INCOMPLETE' : passed ? 'PASS' : 'FAIL', entered };
  });
  // rank only students with all marks entered; ties share a rank
  const completeRows = rows.filter((r) => r.result === 'PASS' || r.result === 'FAIL');
  const ranked = rows.filter((r) => r.result === 'PASS').sort((a, b) => b.total - a.total);
  const highest = completeRows.reduce((top, row) => !top || row.total > top.total ? row : top, null);
  let prev = null, rank = 0;
  ranked.forEach((r, i) => { if (r.total !== prev) { rank = i + 1; prev = r.total; } r.rank = rank; });
  const stats = {
    students: rows.length, complete: completeRows.length, rankedCount: ranked.length,
    passed: ranked.length,
    passPercent: completeRows.length ? Math.round((ranked.length / completeRows.length) * 100) : null,
    classAverage: completeRows.length ? +(completeRows.reduce((a, r) => a + r.percentage, 0) / completeRows.length).toFixed(1) : null,
    highest: highest ? { name: highest.name, percentage: highest.percentage } : null,
    subjects: schedule.map((s) => {
      const got = rows.map((r) => r.subjects.find((x) => String(x.subjectId) === String(s.subjectId))).filter((x) => x && (x.marks !== null || x.absent));
      const sat = got.filter((x) => !x.absent);
      return { subjectId: s.subjectId, subject: s.subject, maxMarks: s.maxMarks, entered: got.length, absent: got.filter((x) => x.absent).length, failed: sat.filter((x) => !x.pass).length,
        average: sat.length ? +(sat.reduce((a, x) => a + x.marks, 0) / sat.length).toFixed(1) : null, highest: sat.length ? Math.max(...sat.map((x) => x.marks)) : null };
    }),
  };
  return { cls, board, schedule, rows, stats };
}

export async function promotionEligibility(req, examId, sourceClassId, rules) {
  if (!isId(sourceClassId)) throw new HttpError(400, 'Choose a valid source class.');
  if (typeof rules?.allowMissingMarks !== 'boolean') throw new HttpError(400, 'Choose whether missing marks are allowed.');
  const minimumPercentage = Number(rules?.minimumPercentage);
  if (!Number.isFinite(minimumPercentage) || minimumPercentage < 0 || minimumPercentage > 100) {
    throw new HttpError(400, 'Minimum overall percentage must be between 0 and 100.');
  }
  const exam = await loadExam(req, examId);
  if (!exam.published) throw new HttpError(409, 'Publish the exam results before using them for student promotion.');
  if (!classIdsOf(exam).some(id => String(id) === String(sourceClassId))) {
    throw new HttpError(400, 'Choose an exam that includes the source class.');
  }
  const [{ schedule, rows }, activeStudents] = await Promise.all([
    compute(exam, sourceClassId),
    Student.find({ schoolId: req.user.schoolId, classId: sourceClassId, status: 'ACTIVE' }).select('_id').lean(),
  ]);
  if (!schedule.length) throw new HttpError(400, 'The selected exam has no scheduled subjects, so promotion eligibility cannot be calculated.');
  const activeIds = new Set(activeStudents.map(student => String(student._id)));
  return {
    exam: { _id: exam._id, name: exam.name },
    rules: { allowMissingMarks: rules.allowMissingMarks, minimumPercentage },
    subjects: schedule.map(({ subjectId, subject, passMarks, maxMarks }) => ({ subjectId, subject, passMarks, maxMarks })),
    students: rows.filter(row => activeIds.has(String(row.studentId))).map(row => {
      const missing = row.subjects.filter(subject => subject.marks === null && !subject.absent);
      const failed = row.subjects.filter(subject => subject.absent || (subject.marks !== null && !subject.pass));
      const reasons = [];
      if (missing.length && !rules.allowMissingMarks) reasons.push(`Missing marks: ${missing.map(subject => subject.subject).join(', ')}`);
      if (failed.length) reasons.push(`Below subject minimum: ${failed.map(subject => subject.subject).join(', ')}`);
      if (row.percentage < minimumPercentage) reasons.push(`Overall ${row.percentage.toFixed(2)}% is below ${minimumPercentage}%`);
      return {
        studentId: row.studentId,
        name: row.name,
        rollNo: row.rollNo,
        admissionNo: row.admissionNo,
        percentage: row.percentage,
        eligible: reasons.length === 0,
        reasons,
      };
    }),
  };
}

// GET /school/exams/:id/marks-sheet?subjectId=   (staff) – students of the class with their saved marks for one subject
export const marksSheet = asyncHandler(async (req, res) => {
  if (isFamily(req)) throw new HttpError(403, 'Only teachers and the school admin can enter marks.');
  const exam = await loadExam(req, req.params.id);
  const classId = await classIdFor(req, exam);
  const { cls, schedule, rows, stats } = await compute(exam, classId);
  let visibleSchedule = schedule;
  if (req.user.role === 'TEACHER') {
    const profile = await teacherProfile(req);
    if (!profile) throw new HttpError(404, 'Your teacher profile is not linked to this login.');
    const assigned = await Subject.find({ schoolId: req.user.schoolId, classId, teacherId: profile._id }).select('_id').lean();
    const assignedIds = new Set(assigned.map((subject) => String(subject._id)));
    visibleSchedule = schedule.filter((slot) => assignedIds.has(String(slot.subjectId)));
  }
  if (!visibleSchedule.length) throw new HttpError(403, 'No subjects in this exam are assigned to you.');
  const subjectId = req.query.subjectId || visibleSchedule[0]?.subjectId;
  const slot = visibleSchedule.find((s) => String(s.subjectId) === String(subjectId));
  const students = slot ? rows.map((r) => { const s = r.subjects.find((x) => String(x.subjectId) === String(slot.subjectId)); return { studentId: r.studentId, name: r.name, rollNo: r.rollNo, admissionNo: r.admissionNo || '', marks: s.marks, absent: s.absent, saved: s.marks !== null || s.absent }; }) : [];
  res.json({ success: true, data: {
    exam: { _id: exam._id, name: exam.name, term: exam.term, published: !!exam.published, classId, className: className(cls), classes: await examClasses(exam, req), board: cls?.board },
    schedule: stats.subjects.filter((s) => visibleSchedule.some((x) => String(x.subjectId) === String(s.subjectId))).map((s) => ({ ...s, ...visibleSchedule.find((x) => String(x.subjectId) === String(s.subjectId)) })),
    subject: slot || null, students,
  } });
});

// POST /school/marks { examId, subjectId, entries: [{ studentId, marks, absent }] }   (staff)
export const enterMarks = asyncHandler(async (req, res) => {
  const { examId, subjectId, entries } = req.body || {};
  if (!Array.isArray(entries) || !entries.length) throw new HttpError(400, 'Add marks for at least one student.');
  if (entries.length > 300) throw new HttpError(400, 'Too many students in one save.');
  const exam = await loadExam(req, examId);
  const classId = await classIdFor(req, exam);
  if (exam.published) throw new HttpError(409, 'Results are published, so marks are locked. Ask the school admin to unpublish to correct marks.');
  const slot = (exam.schedule || []).find((s) => String(s.subjectId) === String(subjectId));
  if (!slot) throw new HttpError(400, 'This subject is not part of the exam.');
  if (req.user.role === 'TEACHER') {
    const profile = await teacherProfile(req);
    const assigned = profile && await Subject.exists({ _id: slot.subjectId, schoolId: req.user.schoolId, classId, teacherId: profile._id });
    if (!assigned) throw new HttpError(403, 'This subject is not assigned to you.');
  }
  const max = slot.maxMarks || 0;
  const candidateIds = entries.map((entry) => entry.studentId).filter(isId);
  const [classStudents, previouslyMarked] = await Promise.all([
    Student.find({ schoolId: exam.schoolId, classId, _id: { $in: candidateIds } }).select('_id').lean(),
    Mark.find({ examId: exam._id, studentId: { $in: candidateIds } }).select('studentId').lean(),
  ]);
  const inClass = new Set([
    ...classStudents.map(student => String(student._id)),
    ...previouslyMarked.map(mark => String(mark.studentId)),
  ]);
  const clean = [];
  for (const e of entries) {
    if (!inClass.has(String(e.studentId))) throw new HttpError(400, 'One of the students is not in this class.');
    if (e.absent) { clean.push({ studentId: e.studentId, marks: 0, absent: true }); continue; }
    if (e.marks === '' || e.marks === null || e.marks === undefined) continue; // left empty = not entered yet
    const n = Number(e.marks);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `Marks must be a number from 0 to ${max}.`);
    if (Math.round(n * 2) !== n * 2) throw new HttpError(400, 'Marks can only have halves (e.g. 42 or 42.5).');
    clean.push({ studentId: e.studentId, marks: n, absent: false });
  }
  if (!clean.length) throw new HttpError(400, 'Enter marks or mark absent for at least one student.');
  await Mark.bulkWrite(clean.map((e) => ({ updateOne: {
    filter: { schoolId: exam.schoolId, examId: exam._id, studentId: e.studentId, subjectId: slot.subjectId },
    update: { $set: { marks: e.marks, absent: e.absent, updatedBy: req.user._id }, $setOnInsert: { schoolId: exam.schoolId, branchId: exam.branchId, createdBy: req.user._id } }, upsert: true } })));
  res.json({ success: true, message: `Marks saved for ${clean.length} student${clean.length === 1 ? '' : 's'}.`, data: { saved: clean.length } });
});

// GET /school/exams/:id/results   (staff: whole class + stats, before or after publishing; family: own children, published only)
export const examResults = asyncHandler(async (req, res) => {
  const exam = await loadExam(req, req.params.id);
  const classId = await classIdFor(req, exam);
  const { cls, board, schedule, rows, stats } = await compute(exam, classId);
  let list = rows;
  if (isFamily(req)) {
    const fam = await loadFamily(req);
    list = rows.filter((r) => ownsStudent(fam, r.studentId)).map(({ admissionNo, ...r }) => ({ ...r, outOf: stats.complete }));
    if (req.user.role === 'PARENT' && list.length) {
      const acknowledgements = await ReportCardAcknowledgement.find({
        schoolId: req.user.schoolId, examId: exam._id, parentUserId: req.user._id,
        studentId: { $in: list.map((row) => row.studentId) },
      }).select('studentId parentName acknowledgedAt signatureType signatureName signatureImage signedAt').lean();
      const acknowledgementByStudent = new Map(acknowledgements.map((item) => [String(item.studentId), item]));
      list = list.map((row) => ({ ...row, parentAcknowledgement: acknowledgementByStudent.get(String(row.studentId)) || null }));
    }
  } else {
    // Staff: which parents have signed (no signature images in the list).
    const acks = await ReportCardAcknowledgement.find({ schoolId: req.user.schoolId, examId: exam._id }).select('studentId parentName acknowledgedAt signatureType signedAt').lean();
    const byStudent = new Map();
    for (const a of acks) if (!byStudent.has(String(a.studentId))) byStudent.set(String(a.studentId), { parentName: a.parentName, signedAt: a.signedAt || a.acknowledgedAt, signatureType: a.signatureType || null });
    list = rows.map((row) => ({ ...row, parentSigned: byStudent.get(String(row.studentId)) || null }));
  }
  res.json({ success: true, data: {
    exam: { _id: exam._id, name: exam.name, term: exam.term, published: !!exam.published, startDate: exam.startDate, endDate: exam.endDate, classId, classes: await examClasses(exam, req), className: className(cls) },
    board, schedule, results: list, scale: gradeScale(board),
    ...(isFamily(req) ? { stats: { classAverage: stats.classAverage, students: stats.complete } } : { stats }),
  } });
});

// GET /school/my-results?childId=   (parents / students) – published exams of the child's class with a short summary
export const myResults = asyncHandler(async (req, res) => {
  if (!isFamily(req)) throw new HttpError(403, 'This list is for parents and students.');
  const fam = await loadFamily(req);
  const child = (req.query.childId ? fam.students.find((s) => String(s._id) === String(req.query.childId)) : fam.students[0]);
  if (!child) return res.json({ success: true, data: { child: null, exams: [] } });
  const exams = await Exam.find({ schoolId: req.user.schoolId, $or: [{ classId: child.classId }, { classIds: child.classId }], published: true }).sort({ startDate: -1, createdAt: -1 }).limit(20).lean();
  const acknowledgements = await ReportCardAcknowledgement.find({ schoolId: req.user.schoolId, studentId: child._id, parentUserId: req.user._id, examId: { $in: exams.map((exam) => exam._id) } }).select('examId parentName acknowledgedAt signatureType signatureName signatureImage signedAt').lean();
  const acknowledgementByExam = new Map(acknowledgements.map((item) => [String(item.examId), item]));
  const out = [];
  for (const exam of exams) {
    const { rows, stats } = await compute(exam, child.classId);
    const r = rows.find((x) => String(x.studentId) === String(child._id));
    const acknowledgement = acknowledgementByExam.get(String(exam._id));
    out.push({ examId: exam._id, name: exam.name, term: exam.term, startDate: exam.startDate,
      summary: r ? { total: r.total, max: r.max, percentage: r.percentage, grade: r.grade, result: r.result, rank: r.rank || null, outOf: stats.rankedCount } : null,
      // marks per subject with the class average (parent app: subject bars)
      subjects: r ? r.subjects.map((s) => { const st = stats.subjects.find((x) => String(x.subjectId) === String(s.subjectId)); return { subject: s.subject, marks: s.marks, maxMarks: s.maxMarks, absent: s.absent, grade: s.grade, pass: s.pass, classAverage: st?.average ?? null, highest: st?.highest ?? null }; }) : [],
      classAverage: stats.classAverage,
      acknowledgement: acknowledgement ? { parentName: acknowledgement.parentName, acknowledgedAt: acknowledgement.acknowledgedAt, signatureType: acknowledgement.signatureType || null, signatureName: acknowledgement.signatureName || '', signatureImage: acknowledgement.signatureImage || '', signedAt: acknowledgement.signedAt || acknowledgement.acknowledgedAt } : null });
  }
  res.json({ success: true, data: { child: { _id: child._id, name: child.name }, exams: out } });
});

const SIGNATURE_IMAGE_LIMIT = 150 * 1024;
/** Validates the parent's signature from the request body. Old apps that send nothing still acknowledge (no signature). */
function readSignature(body = {}) {
  const type = body.signatureType;
  if (type === undefined || type === null || type === '') return null;
  if (body.confirmed !== true) throw new HttpError(400, 'Please tick the box to confirm you have seen the report card.');
  if (type === 'TYPED') {
    const name = String(body.signatureName || '').replace(/\s+/g, ' ').trim();
    if (name.length < 3 || name.length > 60) throw new HttpError(400, 'Type your full name (3–60 letters) to sign.');
    return { signatureType: 'TYPED', signatureName: name, signatureImage: '' };
  }
  if (type === 'DRAWN' || type === 'IMAGE') {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(body.signatureImage || ''));
    if (!m) throw new HttpError(400, 'The signature must be a JPEG image.');
    const bytes = Buffer.from(m[1], 'base64');
    if (bytes.length < 200 || bytes.length > SIGNATURE_IMAGE_LIMIT) throw new HttpError(400, 'The signature image must be smaller than 150 KB.');
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new HttpError(400, 'The signature must be a JPEG image.');
    return { signatureType: type, signatureName: String(body.signatureName || '').trim().slice(0, 60), signatureImage: String(body.signatureImage) };
  }
  throw new HttpError(400, 'Choose how to sign: type your name, draw, or upload your signature.');
}

export const acknowledgeReportCard = asyncHandler(async (req, res) => {
  if (req.user.role !== 'PARENT') throw new HttpError(403, 'Only a parent can acknowledge a report card.');
  const family = await loadFamily(req);
  if (!ownsStudent(family, req.params.studentId)) throw new HttpError(404, 'Student not found.');
  const exam = await loadExam(req, req.params.id);
  if (!exam.published) throw new HttpError(409, 'Report cards are available after results are published.');
  const student = family.students.find((item) => String(item._id) === String(req.params.studentId));
  const signature = readSignature(req.body);
  const acknowledgement = await ReportCardAcknowledgement.findOneAndUpdate(
    { schoolId: req.user.schoolId, examId: exam._id, studentId: student._id, parentUserId: req.user._id },
    {
      $setOnInsert: { branchId: student.branchId, createdBy: req.user._id, parentName: family.parent?.name || req.user.name || 'Parent', acknowledgedAt: new Date() },
      ...(signature ? { $set: { ...signature, signedAt: new Date() } } : {}),
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  res.json({ success: true, message: signature ? 'Report card signed. Thank you!' : 'Report card acknowledged.', data: { acknowledgement } });
});

// POST /school/exams/:id/unpublish   (admin) – reopen marks for correction
export const unpublishExam = asyncHandler(async (req, res) => {
  const exam = await Exam.findOneAndUpdate({ _id: req.params.id, ...branchFilter(req) }, { published: false }, { new: true });
  if (!exam) throw new HttpError(404, 'Exam not found.');
  res.json({ success: true, message: 'Results unpublished. Marks can be corrected now.', data: { exam } });
});
// POST /school/exams/:id/publish   (admin) – warns when marks are missing
export const publishExam = asyncHandler(async (req, res) => {
  const exam = await loadExam(req, req.params.id);
  const missing = [];
  const classResults = [];
  for (const classId of classIdsOf(exam)) {
    const result = await compute(exam, classId);
    const { cls, stats } = result;
    classResults.push({ classId, rows: result.rows, rankedCount: stats.rankedCount });
    const notEntered = stats.subjects.filter((s) => s.entered < stats.students).map((s) => `${className(cls)}: ${s.subject}`);
    missing.push(...notEntered);
  }
  // Sheet 24 Dec #44: results can be published only after every student's marks are entered (Absent counts as entered).
  if (missing.length) throw new HttpError(409, `Enter all marks before publishing. Marks are missing in: ${missing.join(', ')}.`);
  const doc = await Exam.findOneAndUpdate({ _id: exam._id }, { published: true }, { new: true });
  const rows = classResults.flatMap(({ classId, rows: results, rankedCount }) => results.map((row) => ({ classId, row, rankedCount }))).filter(({ row }) => row.entered > 0);
  const students = await Student.find({ schoolId: exam.schoolId, _id: { $in: rows.map(({ row }) => row.studentId) } }).select('parentIds userId').lean();
  const studentById = new Map(students.map((student) => [String(student._id), student]));
  const parents = await Parent.find({ schoolId: exam.schoolId, _id: { $in: students.flatMap((student) => student.parentIds || []) } }).select('userId').lean();
  const parentUserById = new Map(parents.map((parent) => [String(parent._id), parent.userId]));
  for (const { classId, row, rankedCount } of rows) {
    const student = studentById.get(String(row.studentId));
    const parentUserIds = (student?.parentIds || []).map(parentId => parentUserById.get(String(parentId))).filter(Boolean);
    const recipientUserIds = [...new Set([...parentUserIds, student?.userId].filter(Boolean).map(String))];
    if (!recipientUserIds.length) continue;
    const markSummary = row.subjects.map(subject => `${subject.subject}: ${subject.absent ? 'AB' : subject.marks === null ? '—' : `${subject.marks}/${subject.maxMarks}`}`).join('; ');
    await Notification.updateOne(
      { schoolId: exam.schoolId, reminderKey: `exam-result:${exam._id}:${row.studentId}` },
      { $setOnInsert: {
        schoolId: exam.schoolId,
        branchId: exam.branchId,
        title: `Results published: ${exam.name}`,
        body: `${row.name}: ${markSummary}. Total ${row.total}/${row.max} (${row.percentage}%), ${row.result}${row.rank ? `, rank ${row.rank} of ${rankedCount}` : ''}. Report card is available.`,
        audience: 'TARGETED',
        recipientUserIds,
        source: 'RESULTS',
        reminderKey: `exam-result:${exam._id}:${row.studentId}`,
        createdBy: req.user._id,
      } },
      { upsert: true },
    );
  }
  res.json({ success: true, message: 'Results published. Parents can now see them.', data: { exam: doc } });
});

async function attendanceFor(student, exam) {
  try {
    const year = await AcademicYear.findOne({ schoolId: exam.schoolId, isCurrent: true }).select('startDate').lean();
    const from = year?.startDate ? new Date(year.startDate) : new Date(Date.now() - 365 * 864e5);
    const to = exam.endDate ? new Date(new Date(exam.endDate).getTime() + 864e5) : new Date();
    const docs = await Attendance.find({ schoolId: exam.schoolId, type: 'STUDENT', classId: exam.classId, date: { $gte: from, $lt: to } }).select('records').lean();
    let present = 0, total = 0;
    for (const d of docs) for (const r of d.records || []) if (String(r.personId) === String(student.studentId)) { total++; const ss = sessionsOf(r); present += (ss.fn ? 0.5 : 0) + (ss.an ? 0.5 : 0); }   // forenoon + afternoon = 1 day
    return total ? { present, total } : null;
  } catch { return null; }
}

// GET /school/exams/:id/report-card/:studentId   → PDF for one student
// GET /school/exams/:id/report-cards             → PDF for the whole class (staff)
export const reportCard = asyncHandler(async (req, res) => {
  const exam = await loadExam(req, req.params.id);
  const classId = await classIdFor(req, exam);
  const all = !req.params.studentId;
  if (all && isFamily(req)) throw new HttpError(403, 'You can download your own child’s report card.');
  if (!all && isFamily(req) && !ownsStudent(await loadFamily(req), req.params.studentId)) throw new HttpError(404, 'Student not found.');
  const scopedExam = { ...exam, classId };
  const { cls, board, rows, stats } = await compute(exam, classId);
  const pick = all ? rows.filter((r) => r.entered > 0) : rows.filter((r) => String(r.studentId) === String(req.params.studentId));
  if (!pick.length) throw new HttpError(404, all ? 'No marks entered yet.' : 'No marks found for this student.');
  const school = await School.findById(exam.schoolId).select('name city state').lean();
  const year = await quiet(() => AcademicYear.findOne({ _id: exam.academicYearId || cls?.academicYearId }).select('name').lean(), null);
  const design = await quiet(() => ReportCardDesign.findOne({ schoolId: exam.schoolId }).lean(), null);
  const remarks = new Map((await quiet(() => ExamRemark.find({ examId: exam._id }).lean(), [])).map((r) => [String(r.studentId), r.remark]));
  const cards = [];
  for (const r of pick) {
    const acknowledgement = isFamily(req)
      ? await ReportCardAcknowledgement.findOne({ schoolId: req.user.schoolId, examId: exam._id, studentId: r.studentId, parentUserId: req.user._id }).select('parentName acknowledgedAt signatureType signatureName signatureImage signedAt').lean()
      : await ReportCardAcknowledgement.findOne({ schoolId: req.user.schoolId, examId: exam._id, studentId: r.studentId }).sort({ signedAt: -1, acknowledgedAt: -1 }).select('parentName acknowledgedAt signatureType signatureName signatureImage signedAt').lean();
    cards.push({ ...r, attendance: await attendanceFor(r, scopedExam), remark: remarks.get(String(r.studentId)) || '', parentAcknowledgement: acknowledgement });
  }
  const buf = buildReportCardPdf({ school, exam, cls, board, year: year?.name, cards, outOf: stats.complete, scale: gradeScale(board), design });
  const safe = `${all ? className(cls) : pick[0].name}-${exam.name}`.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Report-card-${safe}.pdf"`);
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
});

// GET /school/exams/:id/remarks   (staff) – remark per student
export const getRemarks = asyncHandler(async (req, res) => {
  if (isFamily(req)) throw new HttpError(403, 'Only teachers and the school admin can see remarks here.');
  const exam = await loadExam(req, req.params.id);
  const classId = await classIdFor(req, exam);
  const { rows } = await compute(exam, classId);
  const saved = new Map((await ExamRemark.find({ examId: exam._id }).lean()).map((r) => [String(r.studentId), r.remark]));
  res.json({ success: true, data: { students: rows.map((r) => ({ studentId: r.studentId, name: r.name, rollNo: r.rollNo, percentage: r.percentage, grade: r.grade, result: r.result, remark: saved.get(String(r.studentId)) || '' })) } });
});

// PUT /school/exams/:id/remarks { remarks: [{ studentId, remark }] }   (staff)
export const saveRemarks = asyncHandler(async (req, res) => {
  if (isFamily(req)) throw new HttpError(403, 'Only teachers and the school admin can write remarks.');
  const exam = await loadExam(req, req.params.id);
  const classId = await classIdFor(req, exam);
  const list = (Array.isArray(req.body?.remarks) ? req.body.remarks : []).filter((r) => isId(r.studentId)).slice(0, 300);
  if (!list.length) throw new HttpError(400, 'Nothing to save.');
  const inClass = new Set((await Student.find({ schoolId: exam.schoolId, classId, _id: { $in: list.map((r) => r.studentId) } }).select('_id').lean()).map((s) => String(s._id)));
  const ok = list.filter((r) => inClass.has(String(r.studentId)));
  await ExamRemark.bulkWrite(ok.map((r) => ({ updateOne: { filter: { schoolId: exam.schoolId, examId: exam._id, studentId: r.studentId },
    update: { $set: { remark: String(r.remark || '').replace(/\s+/g, ' ').trim().slice(0, 300), updatedBy: req.user._id }, $setOnInsert: { schoolId: exam.schoolId, branchId: exam.branchId, createdBy: req.user._id } }, upsert: true } })));
  res.json({ success: true, message: `Remarks saved for ${ok.length} student${ok.length === 1 ? '' : 's'}.`, data: { saved: ok.length } });
});

// POST /school/exams/:id/remarks/ai { studentIds? }   (staff) – AI drafts a remark per student from their marks (not saved)
export const aiRemarks = asyncHandler(async (req, res) => {
  if (isFamily(req)) throw new HttpError(403, 'Only teachers and the school admin can write remarks.');
  const exam = await loadExam(req, req.params.id);
  const classId = await classIdFor(req, exam);
  const { rows } = await compute(exam, classId);
  const want = Array.isArray(req.body?.studentIds) && req.body.studentIds.length ? new Set(req.body.studentIds.map(String)) : null;
  const pick = rows.filter((r) => r.entered > 0 && (!want || want.has(String(r.studentId)))).slice(0, 40);
  if (!pick.length) throw new HttpError(400, 'Enter marks first – remarks are written from the marks.');
  // first names only; numbers only from this exam
  const data = pick.map((r, i) => ({ n: i + 1, firstName: String(r.name).split(' ')[0], percentage: r.percentage, result: r.result, strong: r.subjects.filter((s) => s.marks !== null && s.maxMarks && s.marks / s.maxMarks >= 0.8).map((s) => s.subject), weak: r.subjects.filter((s) => s.absent || (s.marks !== null && !s.pass) || (s.marks !== null && s.maxMarks && s.marks / s.maxMarks < 0.5)).map((s) => s.subject) }));
  const out = await generateJson([
    { role: 'system', content: 'You are an experienced Indian class teacher writing report-card remarks. For each student write ONE remark of 1-2 sentences (max 35 words): start with a genuine positive, then one specific area to improve, encouraging tone. Use the first name. Do not invent marks. Vary the wording between students.' },
    { role: 'user', content: `Exam: ${exam.name}. Students: ${JSON.stringify(data)}` },
  ], { type: 'object', properties: { remarks: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' }, remark: { type: 'string' } }, required: ['n', 'remark'] } } }, required: ['remarks'] }, { maxTokens: 3000, temperature: 0.6 });
  const byN = new Map((out?.remarks || []).map((r) => [Number(r.n), String(r.remark || '').trim().slice(0, 300)]));
  res.json({ success: true, data: { remarks: pick.map((r, i) => ({ studentId: r.studentId, name: r.name, remark: byN.get(i + 1) || '' })).filter((r) => r.remark) } });
});
