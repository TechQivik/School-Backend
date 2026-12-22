// Parent / student views (mobile app):
//   GET /school/my-attendance?childId=&month=YYYY-MM  – one child's month: each day, month totals, year totals, absent days
//   GET /school/calendar?month=YYYY-MM&childId=       – events, holidays and exams of a month (all roles)
import mongoose from 'mongoose';
import { Attendance, Event, Exam, Leave } from '../models/ops.models.js';
import { AcademicYear, ClassRoom, Subject } from '../models/academic.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { isFamily, loadFamily } from '../utils/family.js';
import { sessionsOf, statusOf } from '../utils/attendance.js';

// Events saved before the Holiday type existed have no type: a name with "holiday" / "vacation" counts as a holiday.
const HOLIDAY_WORDS = /holiday|vacation/i;
const HOLIDAY_QUERY = { $or: [{ type: 'HOLIDAY' }, { type: { $in: [null] }, name: HOLIDAY_WORDS }] };
const isHoliday = (e) => e.type === 'HOLIDAY' || (!e.type && HOLIDAY_WORDS.test(e.name || ''));
import { teacherClassIds } from '../utils/teacherScope.js';

const DAY = 864e5;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const utcDay = (d) => { const x = new Date(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())); };

/** "2026-12" → [1 Dec 00:00 UTC, 31 Dec 23:59:59.999 UTC]; default: this month. */
function monthRange(month) {
  const now = new Date();
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  const y = m ? Number(m[1]) : now.getUTCFullYear(), mo = m ? Number(m[2]) - 1 : now.getUTCMonth();
  if (mo < 0 || mo > 11 || y < 2000 || y > 2100) throw new HttpError(400, 'Choose a valid month (YYYY-MM).');
  const start = new Date(Date.UTC(y, mo, 1));
  const end = new Date(Date.UTC(y, mo + 1, 1) - 1);
  return { start, end, key: `${y}-${String(mo + 1).padStart(2, '0')}` };
}

/** Every date (YYYY-MM-DD) of [from, to] that falls inside [start, end]. */
function daysIn(from, to, start, end) {
  const out = [];
  let d = utcDay(from) < start ? new Date(start) : utcDay(from);
  const last = utcDay(to || from) > end ? utcDay(end) : utcDay(to || from);
  for (let i = 0; d <= last && i < 400; i++, d = new Date(d.getTime() + DAY)) out.push(iso(d));
  return out;
}

async function pickChild(req) {
  const family = await loadFamily(req);
  const child = req.query.childId ? family?.students.find((s) => String(s._id) === String(req.query.childId)) : family?.students[0];
  if (!child) throw new HttpError(404, 'Student not found.');
  return child;
}

/** One child's attendance days (with the class's days on which the child was not marked). */
async function childDays(child, start, end) {
  const idMatch = { $in: [child._id, String(child._id)] };
  const [classSheets, ownSheets] = await Promise.all([
    child.classId ? Attendance.find({ schoolId: child.schoolId, type: 'STUDENT', classId: child.classId, date: { $gte: start, $lte: end } }).select('date classId records').lean() : [],
    Attendance.find({ schoolId: child.schoolId, type: 'STUDENT', 'records.personId': idMatch, date: { $gte: start, $lte: end } }).select('date classId records').lean(),
  ]);
  const byDate = new Map();
  for (const sheet of [...ownSheets, ...classSheets]) {
    const date = iso(sheet.date);
    const rec = (sheet.records || []).find((r) => String(r.personId) === String(child._id));
    const prev = byDate.get(date);
    if (rec) {
      const s = sessionsOf(rec);
      byDate.set(date, { date, status: statusOf(s), forenoon: s.fn ? 'PRESENT' : 'ABSENT', afternoon: s.an ? 'PRESENT' : 'ABSENT', remark: rec.remark || '' });
    } else if (!prev) byDate.set(date, { date, status: 'NOT_MARKED' });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function totals(days) {
  const t = { workingDays: 0, present: 0, absent: 0, halfDay: 0, notMarked: 0, sessions: 0, sessionsPresent: 0 };
  for (const d of days) {
    t.workingDays++;
    if (d.status === 'NOT_MARKED') { t.notMarked++; continue; }
    if (d.status === 'PRESENT') t.present++; else if (d.status === 'ABSENT') t.absent++; else t.halfDay++;
    t.sessions += 2; t.sessionsPresent += (d.forenoon === 'PRESENT') + (d.afternoon === 'PRESENT');
  }
  t.percentage = t.sessions ? +((t.sessionsPresent / t.sessions) * 100).toFixed(2) : null;
  delete t.sessions; delete t.sessionsPresent;
  return t;
}

export const myAttendance = asyncHandler(async (req, res) => {
  if (!isFamily(req)) throw new HttpError(403, 'This view is for parents and students.');
  const child = await pickChild(req);
  const { start, end, key } = monthRange(req.query.month);
  // School year of the child's class (for the overall %); else the last 12 months.
  const cls = child.classId ? await ClassRoom.findOne({ _id: child.classId, schoolId: child.schoolId }).select('name section academicYearId').lean() : null;
  const year = cls?.academicYearId ? await AcademicYear.findOne({ _id: cls.academicYearId, schoolId: child.schoolId }).select('name startDate endDate').lean() : null;
  const yearStart = year ? utcDay(year.startDate) : new Date(Date.now() - 365 * DAY);
  const yearEnd = year ? new Date(utcDay(year.endDate).getTime() + DAY - 1) : new Date();
  const todayEnd = new Date(utcDay(new Date()).getTime() + DAY - 1);

  const [days, yearDays, holidayDocs, leaveDocs] = await Promise.all([
    childDays(child, start, end),
    childDays(child, yearStart, yearEnd < todayEnd ? yearEnd : todayEnd),
    Event.find({ schoolId: child.schoolId, branchId: child.branchId, date: { $lte: end }, $and: [HOLIDAY_QUERY, { $or: [{ endDate: { $gte: start } }, { endDate: null, date: { $gte: start } }] }] }).select('name date endDate').lean(),
    Leave.find({ schoolId: child.schoolId, applicantType: 'STUDENT', applicantId: child._id, status: 'APPROVED', fromDate: { $lte: end }, toDate: { $gte: start } }).select('leaveType fromDate toDate reason').lean(),
  ]);
  const holidays = holidayDocs.flatMap((h) => daysIn(h.date, h.endDate, start, end).map((date) => ({ date, name: h.name })));
  const leaves = leaveDocs.flatMap((l) => daysIn(l.fromDate, l.toDate, start, end).map((date) => ({ date, type: l.leaveType, reason: l.reason || '' })));
  const month = { ...totals(days), leavesTaken: new Set(leaves.map((l) => l.date)).size, holidays: new Set(holidays.map((h) => h.date)).size };
  const overall = totals(yearDays);
  // Year at a glance: every month of the school year (up to this month) with its totals.
  const months = [];
  for (let d = new Date(Date.UTC(yearStart.getUTCFullYear(), yearStart.getUTCMonth(), 1)); d <= yearEnd && d <= todayEnd && months.length < 15; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const mk = iso(d).slice(0, 7);
    const t = totals(yearDays.filter((x) => x.date.startsWith(mk)));
    months.push({ month: mk, workingDays: t.workingDays, present: t.present, absent: t.absent, halfDay: t.halfDay, percentage: t.percentage });
  }
  res.json({ success: true, data: {
    child: { _id: child._id, name: child.name, admissionNo: child.admissionNo || '', className: cls ? `${cls.name}${cls.section ? ` - ${cls.section}` : ''}` : '' },
    month: key, range: { from: iso(yearStart), to: iso(yearEnd), year: year?.name || '' },
    days, holidays, leaves, summary: month, overall, months,
    absentDays: yearDays.filter((d) => d.status === 'ABSENT' || d.status === 'PARTIAL').reverse().slice(0, 120),
  } });
});

export const calendar = asyncHandler(async (req, res) => {
  const { start, end, key } = monthRange(req.query.month);
  const mods = req.tenant?.modules || new Set();
  // Whose calendar: family → the child's class and branch; teacher → own classes; admin → the branch filter.
  let base = branchFilter(req), classIds = null;
  if (isFamily(req)) {
    const child = await pickChild(req);
    base = { schoolId: child.schoolId, branchId: child.branchId };
    classIds = child.classId ? [child.classId] : [];
  } else if (req.user.role === 'TEACHER') {
    classIds = await teacherClassIds(req);
  }
  const [events, exams] = await Promise.all([
    mods.has('EVENTS') ? Event.find({ ...base, date: { $lte: end }, $or: [{ endDate: { $gte: start } }, { endDate: null, date: { $gte: start } }, { endDate: { $exists: false }, date: { $gte: start } }] }).select('name date endDate type description').sort({ date: 1 }).lean() : [],
    mods.has('EXAMS') ? Exam.find({ ...base, ...(classIds ? { $or: [{ classId: { $in: classIds } }, { classIds: { $in: classIds } }] } : {}),
      $and: [{ $or: [{ startDate: { $lte: end } }, { 'schedule.date': { $lte: end } }] }, { $or: [{ endDate: { $gte: start } }, { 'schedule.date': { $gte: start } }] }] })
      .select('name term startDate endDate schedule').lean() : [],
  ]);
  const subjectIds = [...new Set(exams.flatMap((e) => (e.schedule || []).map((s) => String(s.subjectId))))].filter((id) => mongoose.isValidObjectId(id));
  const subjects = subjectIds.length ? await Subject.find({ schoolId: req.user.schoolId, _id: { $in: subjectIds } }).select('name').lean() : [];
  const subjectName = new Map(subjects.map((s) => [String(s._id), s.name]));
  const items = [];
  for (const e of events) items.push({ kind: isHoliday(e) ? 'HOLIDAY' : 'EVENT', _id: e._id, title: e.name, from: iso(e.date), to: iso(e.endDate || e.date), note: e.description || '', days: daysIn(e.date, e.endDate, start, end) });
  for (const ex of exams) {
    const papers = (ex.schedule || []).filter((s) => s.date && new Date(s.date) >= start && new Date(s.date) <= end);
    if (papers.length) for (const p of papers) items.push({ kind: 'EXAM', _id: `${ex._id}-${p.subjectId}`, title: `${subjectName.get(String(p.subjectId)) || 'Exam'} – ${ex.name}`, from: iso(p.date), to: iso(p.date), note: [p.startTime, p.endTime].filter(Boolean).join(' – '), days: [iso(p.date)] });
    else if (ex.startDate) items.push({ kind: 'EXAM', _id: String(ex._id), title: ex.name, from: iso(ex.startDate), to: iso(ex.endDate || ex.startDate), note: ex.term || '', days: daysIn(ex.startDate, ex.endDate, start, end) });
  }
  items.sort((a, b) => a.from.localeCompare(b.from) || a.kind.localeCompare(b.kind));
  res.json({ success: true, data: { month: key, items } });
});
