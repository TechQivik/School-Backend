// Builds the small, child-specific summary the AI is allowed to see.
// Data minimisation (plan section 6.8): first name only, no ids, phone numbers, addresses or other
// students. Every query is limited to the signed-in family's own child.
import { ClassRoom, Subject } from '../models/academic.models.js';
import { sessionsOf, statusOf } from '../utils/attendance.js';
import { Attendance, Event, Exam, FeeInvoice, Homework, Notification, Period } from '../models/ops.models.js';
import HttpError from '../utils/httpError.js';
import { familyFilter, loadFamily } from '../utils/family.js';

const TZ = 'Asia/Kolkata';
/** Today's date and weekday (1 = Monday … 7 = Sunday) in India time. */
export function indiaToday(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(now).map((p) => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const weekday = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[parts.weekday];
  return { day, weekday, start: new Date(`${day}T00:00:00+05:30`) };
}
const d = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short' }) : undefined);
const cut = (s, n) => (s && String(s).length > n ? String(s).slice(0, n) + '…' : s || undefined);
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'the student';
const has = (req, mod) => !!req.tenant?.modules?.has?.(mod); // modules is a Set (tenant middleware)
const safe = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };

/** Picks the child the question is about; parents may only pick their own children. */
export async function pickChild(req, childId) {
  const family = await loadFamily(req);
  if (!family?.students?.length) throw new HttpError(409, 'Your login is not linked to a student yet. Please ask the school office to link it.');
  if (!childId) return family.students[0];
  const child = family.students.find((s) => String(s._id) === String(childId));
  if (!child) throw new HttpError(403, 'You can only ask about your own child.');
  return child;
}

/** Compact JSON summary of one child's school day for the AI prompt. */
export async function childContext(req, child) {
  const schoolId = req.user.schoolId;
  const { day, weekday, start } = indiaToday();
  const in7 = new Date(start.getTime() + 7 * 864e5);
  const since30 = new Date(start.getTime() - 30 * 864e5);
  const cls = child.classId ? await safe(() => ClassRoom.findOne({ _id: child.classId, schoolId }).select('name section board').lean(), null) : null;

  const subjectNames = new Map();
  const subjectName = async (id) => {
    if (!id) return undefined;
    if (!subjectNames.has(String(id))) subjectNames.set(String(id), (await safe(() => Subject.findOne({ _id: id, schoolId }).select('name').lean(), null))?.name);
    return subjectNames.get(String(id));
  };

  const ctx = {
    today: day,
    student: { firstName: firstName(child.name), class: cls ? `${cls.name}${cls.section ? ' ' + cls.section : ''}` : undefined, board: cls?.board },
  };

  if (has(req, 'TIMETABLE') && child.classId) {
    const periods = await safe(() => Period.find({ schoolId, classId: child.classId, day: weekday }).sort({ period: 1 }).lean(), []);
    ctx.timetableToday = await Promise.all(periods.slice(0, 10).map(async (p) => ({ period: p.period, time: p.startTime ? `${p.startTime}-${p.endTime || ''}` : undefined, subject: await subjectName(p.subjectId) })));
  }
  if (has(req, 'HOMEWORK') && child.classId) {
    const hw = await safe(() => Homework.find({ schoolId, classId: child.classId, $or: [{ dueDate: { $gte: start } }, { dueDate: null }] }).sort({ dueDate: 1, createdAt: -1 }).limit(8).lean(), []);
    ctx.homework = await Promise.all(hw.map(async (h) => ({
      title: h.title, subject: await subjectName(h.subjectId), due: d(h.dueDate), details: cut(h.description, 220),
      parentSigned: (h.signatures || []).some((s) => String(s.studentId) === String(child._id)),
    })));
  }
  if (has(req, 'STUDENT_ATTENDANCE') && child.classId) {
    const days = await safe(() => Attendance.find({ schoolId, type: 'STUDENT', classId: child.classId, date: { $gte: since30 } }).select('date records').lean(), []);
    const count = { fullDayPresent: 0, fullDayAbsent: 0, partialDays: 0, forenoonPresent: 0, afternoonPresent: 0 };
    let todayStatus;
    for (const a of days) {
      const rec = (a.records || []).find((r) => String(r.personId) === String(child._id));
      if (!rec) continue;
      const ss = sessionsOf(rec), st = statusOf(ss);
      if (st === 'PRESENT') count.fullDayPresent++; else if (st === 'ABSENT') count.fullDayAbsent++; else count.partialDays++;
      if (ss.fn) count.forenoonPresent++; if (ss.an) count.afternoonPresent++;
      if (indiaToday(new Date(a.date)).day === day) todayStatus = st === 'PRESENT' ? 'present (forenoon and afternoon)' : st === 'ABSENT' ? 'absent (forenoon and afternoon)' : `present in the ${ss.fn ? 'forenoon' : 'afternoon'} only`;
    }
    const marked = count.fullDayPresent + count.fullDayAbsent + count.partialDays;
    // percent counts both sessions of every marked day
    ctx.attendanceLast30Days = { daysMarked: marked, ...count, percent: marked ? Math.round(((count.forenoonPresent + count.afternoonPresent) / (2 * marked)) * 100) : undefined, today: todayStatus || 'not marked yet' };
  }
  if (has(req, 'FEES')) {
    const fees = await safe(() => FeeInvoice.find({ schoolId, studentId: child._id, status: { $ne: 'PAID' } }).sort({ dueDate: 1 }).limit(6).lean(), []);
    ctx.feesDue = fees.map((f) => ({ title: f.title, balanceRupees: Math.max(0, (f.amount || 0) - (f.discount || 0) - (f.paid || 0)), due: d(f.dueDate), status: f.status }));
  }
  if (has(req, 'NOTIFICATIONS')) {
    const filter = { $and: [{ schoolId, branchId: child.branchId }, familyFilter('notifications', { studentIds: [child._id], classIds: child.classId ? [child.classId] : [] }, req.user.role)] };
    const notes = await safe(() => Notification.find(filter).sort({ createdAt: -1 }).limit(5).lean(), []);
    ctx.latestNotices = notes.map((n) => ({ title: n.title, message: cut(n.body, 180), date: d(n.createdAt) }));
  }
  if (has(req, 'EVENTS')) {
    const ev = await safe(() => Event.find({ schoolId, branchId: child.branchId, date: { $gte: start } }).sort({ date: 1 }).limit(4).lean(), []);
    ctx.upcomingEvents = ev.map((e) => ({ name: e.name, date: d(e.date), details: cut(e.description, 120) }));
  }
  if (has(req, 'EXAMS') && child.classId) {
    const ex = await safe(() => Exam.find({ schoolId, classId: child.classId, $or: [{ startDate: { $gte: start } }, { endDate: { $gte: start } }] }).sort({ startDate: 1 }).limit(3).lean(), []);
    ctx.upcomingExams = ex.map((e) => ({ name: e.name, from: d(e.startDate), to: d(e.endDate) }));
  }
  ctx.within7Days = d(in7);
  return ctx;
}
