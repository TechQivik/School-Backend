// "Today at school" facts for the School Admin and teachers: the numbers and short lists the AI summarises
// and the app shows. Teachers see only their own classes (class teacher / subject / timetable) and no money
// unless their Fees access allows it. Names are shown as "First L." – no phone numbers, addresses or ids to the AI.
import { AcademicYear, Admission, ClassRoom, Student, Subject, Teacher } from '../models/academic.models.js';
import { Attendance, Event, Exam, FeeInvoice, Homework, InventoryItem, Leave, Mark, Period } from '../models/ops.models.js';
import { effectiveMatrix } from '../utils/permissions.js';
import { indiaToday } from './context.js';
import { sessionsOf } from '../utils/attendance.js';
import { isSchoolAdminRole } from '../utils/roles.js';

const safe = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
const short = (name) => { const p = String(name || '').trim().split(/\s+/).filter(Boolean); return p.length ? `${p[0]}${p.length > 1 ? ' ' + p[p.length - 1][0].toUpperCase() + '.' : ''}` : 'Student'; };
const dd = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }) : undefined);
const rupees = (n) => Math.round(Number(n) || 0);
const balance = (f) => Math.max(0, (f.amount || 0) - (f.discount || 0) - (f.paid || 0));

/** Classes a teacher works with: class teacher, subject teacher or in the timetable. Empty = not assigned yet. */
async function teacherClassIds(req) {
  const t = await safe(() => Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id').lean(), null);
  if (!t) return [];
  const [ct, subj, per] = await Promise.all([
    safe(() => ClassRoom.find({ schoolId: req.user.schoolId, classTeacherId: t._id }).select('_id').lean(), []),
    safe(() => Subject.find({ schoolId: req.user.schoolId, teacherId: t._id }).select('classId').lean(), []),
    safe(() => Period.find({ schoolId: req.user.schoolId, teacherId: t._id }).select('classId').lean(), []),
  ]);
  return [...new Set([...ct.map((c) => String(c._id)), ...subj.map((s) => String(s.classId)), ...per.map((p) => String(p.classId))].filter((x) => x && x !== 'undefined'))];
}

export async function schoolFacts(req) {
  const schoolId = req.user.schoolId, isAdmin = isSchoolAdminRole(req.user);
  const has = (m) => !!req.tenant?.modules?.has?.(m);
  const perms = isAdmin ? null : await safe(() => effectiveMatrix(req.user.role, schoolId, req.user._id), {});
  const canView = (m) => has(m) && (isAdmin || (perms?.[m] || []).includes('view'));
  const { day, start } = indiaToday();
  const end = new Date(start.getTime() + 864e5), in7 = new Date(start.getTime() + 7 * 864e5), in14 = new Date(start.getTime() + 14 * 864e5), ago30 = new Date(start.getTime() - 30 * 864e5);

  // ---- scope
  const base = { schoolId };
  if (!isAdmin && req.user.branchId) base.branchId = req.user.branchId;
  const year = await safe(() => AcademicYear.findOne({ schoolId, isCurrent: true }).select('_id').lean(), null);
  let classes = await safe(() => ClassRoom.find({ ...base, ...(year ? { academicYearId: year._id } : {}) }).select('name section classTeacherId').lean(), []);
  if (!classes.length) classes = await safe(() => ClassRoom.find(base).select('name section').lean(), []);
  let scope = 'whole school';
  if (!isAdmin) {
    const mine = await teacherClassIds(req);
    if (mine.length) { classes = classes.filter((c) => mine.includes(String(c._id))); scope = 'your classes'; }
  }
  const classIds = classes.map((c) => c._id);
  const className = new Map(classes.map((c) => [String(c._id), `${c.name}${c.section ? ' ' + c.section : ''}`]));
  const students = await safe(() => Student.find({ ...base, classId: { $in: classIds }, status: 'ACTIVE' }).select('name classId dob').lean(), []);
  const stu = new Map(students.map((s) => [String(s._id), s]));
  const who = (id) => { const s = stu.get(String(id)); return s ? { name: short(s.name), class: className.get(String(s.classId)) || '' } : null; };

  const facts = { date: day, scope, classes: classes.length, students: students.length };
  const lists = {};

  // ---- student attendance today
  if (has('STUDENT_ATTENDANCE')) {
    const att = await safe(() => Attendance.find({ ...base, type: 'STUDENT', date: { $gte: start, $lt: end }, classId: { $in: classIds } }).lean(), []);
    const marked = new Set(att.map((a) => String(a.classId)));
    const absent = [], late = [];   // late = present for only one session (forenoon or afternoon)
    let present = 0, total = 0;
    for (const a of att) for (const r of a.records || []) {
      total += 2;
      const ss = sessionsOf(r); present += (ss.fn ? 1 : 0) + (ss.an ? 1 : 0);
      const w = who(r.personId); if (!w) continue;
      if (!ss.fn && !ss.an) absent.push(w); else if (!ss.fn || !ss.an) late.push({ ...w, session: ss.fn ? 'forenoon only' : 'afternoon only' });
    }
    lists.absentToday = absent.slice(0, 60);
    lists.notMarked = classes.filter((c) => !marked.has(String(c._id))).map((c) => ({ class: className.get(String(c._id)) }));
    lists.halfDay = late.slice(0, 40);
    facts.attendance = { classesMarked: marked.size, classesNotMarked: lists.notMarked.length, presentPercent: total ? Math.round((present / total) * 100) : null, absent: absent.length, presentOneSessionOnly: late.length };
    // absent 3+ of the last 7 school days: early warning
    const week = await safe(() => Attendance.find({ ...base, type: 'STUDENT', date: { $gte: new Date(start.getTime() - 7 * 864e5), $lt: end }, classId: { $in: classIds } }).select('records').lean(), []);
    const cnt = new Map();
    for (const a of week) for (const r of a.records || []) if (!sessionsOf(r).fn && !sessionsOf(r).an) cnt.set(String(r.personId), (cnt.get(String(r.personId)) || 0) + 1);
    lists.oftenAbsent = [...cnt.entries()].filter(([, n]) => n >= 3).map(([id, n]) => ({ ...who(id), days: n })).filter((x) => x.name).slice(0, 20);
  }
  // ---- staff attendance (admin)
  if (isAdmin && has('STAFF_ATTENDANCE')) {
    const att = await safe(() => Attendance.find({ schoolId, type: 'STAFF', date: { $gte: start, $lt: end } }).lean(), []);
    const ids = att.flatMap((a) => (a.records || []).filter((r) => { const ss = sessionsOf(r); return !ss.fn || !ss.an; }).map((r) => r.personId));
    const t = ids.length ? await safe(() => Teacher.find({ schoolId, _id: { $in: ids } }).select('name').lean(), []) : [];
    lists.staffAbsent = t.map((x) => ({ name: short(x.name) }));
    facts.staffAbsent = lists.staffAbsent.length;
  }
  // ---- leave
  if (canView('LEAVE')) {
    const lv = await safe(() => Leave.find({ ...base, status: 'PENDING', ...(isAdmin ? {} : { $or: [{ classId: { $in: classIds } }, { applicantType: 'STAFF' }] }) }).sort({ fromDate: 1 }).limit(20).lean(), []);
    lists.pendingLeaves = lv.filter((l) => isAdmin || l.applicantType === 'STUDENT').map((l) => ({ name: short(l.applicantName), type: l.applicantType === 'STAFF' ? 'Staff' : 'Student', class: className.get(String(l.classId)) || '', from: dd(l.fromDate), to: dd(l.toDate), reason: String(l.reason || '').slice(0, 80) }));
    facts.pendingLeaves = lists.pendingLeaves.length;
  }
  // ---- fees
  if (canView('FEES')) {
    const open = await safe(() => FeeInvoice.find({ ...base, status: { $ne: 'PAID' } }).select('studentId amount discount paid dueDate').lean(), []);
    const scoped = isAdmin ? open : open.filter((f) => stu.has(String(f.studentId)));
    const overdue = scoped.filter((f) => f.dueDate && new Date(f.dueDate) < start);
    const byStudent = new Map();
    for (const f of overdue) byStudent.set(String(f.studentId), (byStudent.get(String(f.studentId)) || 0) + balance(f));
    const extra = isAdmin ? await safe(() => Student.find({ schoolId, _id: { $in: [...byStudent.keys()].filter((id) => !stu.has(id)) } }).select('name classId').lean(), []) : [];
    for (const s of extra) stu.set(String(s._id), s);
    lists.feeOverdue = [...byStudent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([id, amt]) => ({ ...(who(id) || { name: 'Student', class: '' }), balance: rupees(amt) }));
    const paidAll = await safe(() => FeeInvoice.find({ ...base, 'payments.paidAt': { $gte: start, $lt: end } }).select('studentId payments').lean(), []);
    const paidToday = isAdmin ? paidAll : paidAll.filter((f) => stu.has(String(f.studentId)));
    facts.fees = {
      pendingTotal: rupees(scoped.reduce((a, f) => a + balance(f), 0)), overdueTotal: rupees(overdue.reduce((a, f) => a + balance(f), 0)), overdueStudents: byStudent.size,
      dueNext7Days: scoped.filter((f) => f.dueDate && new Date(f.dueDate) >= start && new Date(f.dueDate) < in7).length,
      collectedToday: rupees(paidToday.flatMap((f) => f.payments || []).filter((p) => p.paidAt && new Date(p.paidAt) >= start && new Date(p.paidAt) < end).reduce((a, p) => a + (p.amount || 0), 0)),
    };
  }
  // ---- exams: upcoming, absentees, low scores (last 30 days)
  if (canView('EXAMS')) {
    const upcoming = await safe(() => Exam.find({ ...base, classId: { $in: classIds }, startDate: { $gte: start, $lt: in14 } }).sort({ startDate: 1 }).limit(10).lean(), []);
    lists.upcomingExams = upcoming.map((e) => ({ name: e.name, class: className.get(String(e.classId)) || '', from: dd(e.startDate), to: dd(e.endDate) }));
    const recent = await safe(() => Exam.find({ ...base, classId: { $in: classIds }, $or: [{ startDate: { $gte: ago30, $lt: end } }, { endDate: { $gte: ago30, $lt: end } }] }).select('name classId schedule').lean(), []);
    if (recent.length) {
      const marks = await safe(() => Mark.find({ schoolId, examId: { $in: recent.map((e) => e._id) } }).lean(), []);
      const subjIds = [...new Set(marks.map((m) => String(m.subjectId)))];
      const subj = new Map((await safe(() => Subject.find({ schoolId, _id: { $in: subjIds } }).select('name').lean(), [])).map((s) => [String(s._id), s.name]));
      const exam = new Map(recent.map((e) => [String(e._id), e]));
      const row = (m) => ({ ...(who(m.studentId) || { name: 'Student', class: '' }), exam: exam.get(String(m.examId))?.name, subject: subj.get(String(m.subjectId)) || 'Subject' });
      lists.examAbsent = marks.filter((m) => m.absent).map(row).slice(0, 40);
      lists.lowScores = marks.filter((m) => {
        if (m.absent) return false;
        const sc = (exam.get(String(m.examId))?.schedule || []).find((s) => String(s.subjectId) === String(m.subjectId));
        const pass = sc?.passMarks ?? (sc?.maxMarks ? sc.maxMarks * 0.35 : null);
        return pass !== null && m.marks < pass;
      }).map((m) => ({ ...row(m), marks: m.marks })).slice(0, 40);
    }
    facts.exams = { upcoming14Days: lists.upcomingExams.length, absentRecently: lists.examAbsent?.length || 0, belowPassRecently: lists.lowScores?.length || 0 };
  }
  // ---- homework due today / tomorrow
  if (canView('HOMEWORK')) {
    const hw = await safe(() => Homework.find({ ...base, classId: { $in: classIds }, dueDate: { $gte: start, $lt: new Date(end.getTime() + 864e5) } }).select('title classId dueDate').lean(), []);
    lists.homeworkDue = hw.map((h) => ({ title: h.title, class: className.get(String(h.classId)) || '', due: dd(h.dueDate) }));
    facts.homeworkDueTodayTomorrow = hw.length;
  }
  // ---- admissions, events, stock, birthdays
  if (isAdmin && has('ADMISSIONS')) {
    const ad = await safe(() => Admission.find({ schoolId, status: { $in: ['APPLIED', 'SHORTLISTED'] } }).select('status createdAt').lean(), []);
    facts.admissions = { waiting: ad.length, newThisWeek: ad.filter((a) => a.createdAt && new Date(a.createdAt) >= new Date(start.getTime() - 7 * 864e5)).length };
  }
  if (has('EVENTS')) {
    const ev = await safe(() => Event.find({ ...base, date: { $gte: start, $lt: in7 } }).sort({ date: 1 }).limit(5).lean(), []);
    lists.events = ev.map((e) => ({ name: e.name, date: dd(e.date) }));
  }
  if (isAdmin && has('INVENTORY')) {
    const items = await safe(() => InventoryItem.find({ schoolId }).select('name quantity minStock unit').lean(), []);
    lists.lowStock = items.filter((i) => (i.minStock || 0) > 0 && (i.quantity || 0) <= i.minStock).map((i) => ({ name: i.name, quantity: i.quantity, min: i.minStock })).slice(0, 15);
  }
  const md = day.slice(5);
  lists.birthdays = students.filter((s) => s.dob && new Date(s.dob).toISOString().slice(5, 10) === md).map((s) => who(s._id)).slice(0, 20);
  return { facts, lists };
}
