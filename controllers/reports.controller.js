import mongoose from 'mongoose';
import HttpError from '../utils/httpError.js';
import School from '../models/School.js';
import Subscription from '../models/Subscription.js';
import User from '../models/User.js';
import Branch from '../models/Branch.js';
import { Student, Teacher, Parent, ClassRoom, Admission } from '../models/academic.models.js';
import { FeeInvoice, Attendance, Leave, Event, Meeting, Exam, Mark, DailyActivity, ExtraCurricular, Notification, InventoryItem, Feedback } from '../models/ops.models.js';
import { syncExpired, monthlyValue } from '../utils/subscriptions.js';
import { effectiveMatrix } from '../utils/permissions.js';
import { groupTotals, sessionPct } from '../utils/attendance.js';
import { teacherClassIds } from '../utils/teacherScope.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import { FEE_NOTIFICATION_SOURCES } from '../utils/feeNotifications.js';

const monthKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
function lastMonths(n) {
  const out = [], now = new Date();
  for (let i = n - 1; i >= 0; i--) out.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  return out;
}
const fill = (months, rows, field = 'total') => { const m = Object.fromEntries(rows.map((r) => [r._id, r[field]])); return months.map((k) => ({ month: k, value: m[k] || 0 })); };

// ---- Super Admin: platform-wide analytics
export const platformOverview = asyncHandler(async (_req, res) => {
  const months = lastMonths(12);
  const since = new Date(`${months[0]}-01T00:00:00Z`);
  const now = new Date(), in30 = new Date(Date.now() + 30 * 86400000);
  const [schoolsByStatus, usersByRole, students, teachers, activeSubs, revenueRows, newSchoolRows, planRows, topRows, boardRows, expiring] = await Promise.all([
    School.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]),
    Student.countDocuments(), Teacher.countDocuments(),
    Subscription.find({ status: 'ACTIVE', endDate: { $gte: now } }).populate('planId', 'name').lean(),
    Subscription.aggregate([{ $match: { startDate: { $gte: since }, status: { $ne: 'CANCELLED' } } }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$startDate' } }, total: { $sum: '$amount' } } }]),
    School.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, total: { $sum: 1 } } }]),
    Subscription.aggregate([{ $match: { status: 'ACTIVE', endDate: { $gte: now } } }, { $lookup: { from: 'subscriptionplans', localField: 'planId', foreignField: '_id', as: 'p' } }, { $group: { _id: { $arrayElemAt: ['$p.name', 0] }, n: { $sum: 1 } } }]),
    Student.aggregate([{ $group: { _id: '$schoolId', students: { $sum: 1 } } }, { $sort: { students: -1 } }, { $limit: 8 }, { $lookup: { from: 'schools', localField: '_id', foreignField: '_id', as: 's' } }, { $project: { students: 1, name: { $arrayElemAt: ['$s.name', 0] } } }]),
    ClassRoom.aggregate([{ $group: { _id: '$board', n: { $sum: 1 } } }]),
    Subscription.find({ status: 'ACTIVE', endDate: { $gte: now, $lte: in30 } }).sort({ endDate: 1 }).populate('schoolId', 'name').populate('planId', 'name').lean(),
  ]);
  const mrr = activeSubs.reduce((sum, s) => sum + s.amount / Math.max(1, Math.round((s.endDate - s.startDate) / (30.44 * 86400000))), 0);
  const kv = (rows) => Object.fromEntries(rows.map((r) => [r._id, r.n]));
  res.json({ success: true, data: {
    totals: { schools: schoolsByStatus.reduce((a, r) => a + r.n, 0), activeSubscriptions: activeSubs.length, students, teachers, mrr: Math.round(mrr), arr: Math.round(mrr * 12) },
    schoolsByStatus: kv(schoolsByStatus), usersByRole: kv(usersByRole),
    revenueByMonth: fill(months, revenueRows), newSchoolsByMonth: fill(months, newSchoolRows),
    planDistribution: planRows.map((r) => ({ plan: r._id || 'Unknown', schools: r.n })),
    topSchools: topRows.map((r) => ({ name: r.name || 'Unknown', students: r.students })),
    classesByBoard: boardRows.map((r) => ({ board: r._id, classes: r.n })),
    expiringSoon: expiring.map((s) => ({ school: s.schoolId?.name, plan: s.planId?.name, endDate: s.endDate, amount: s.amount })),
  } });
});

// ---- School Admin: one school's analytics (all branches, or ?branchId)
export const schoolOverview = asyncHandler(async (req, res) => {
  if (req.query.branchId && !mongoose.isValidObjectId(req.query.branchId)) throw new HttpError(400, 'Invalid branchId.');
  const base = { schoolId: req.user.schoolId, ...(req.query.branchId ? { branchId: new mongoose.Types.ObjectId(req.query.branchId) } : {}) };
  const from30 = new Date(Date.now() - 30 * 86400000);
  const [students, teachers, byClass, fee, feeClassRows, feedbackClassRows, feedbackCategoryRows, att, adm, academicRows, dailyActivityRows, extraActivityRows] = await Promise.all([
    Student.countDocuments({ ...base, status: 'ACTIVE' }), Teacher.countDocuments(base),
    Student.aggregate([{ $match: { ...base, status: 'ACTIVE' } }, { $group: { _id: '$classId', n: { $sum: 1 } } }, { $lookup: { from: 'classrooms', localField: '_id', foreignField: '_id', as: 'c' } }, { $project: { students: '$n', name: { $arrayElemAt: ['$c.name', 0] }, section: { $arrayElemAt: ['$c.section', 0] }, board: { $arrayElemAt: ['$c.board', 0] } } }, { $sort: { name: 1 } }]),
    FeeInvoice.aggregate([{ $match: base }, { $group: { _id: null, billed: { $sum: { $subtract: ['$amount', '$discount'] } }, collected: { $sum: '$paid' } } }]),
    FeeInvoice.aggregate([{ $match: { ...base, classId: { $ne: null } } }, { $group: { _id: { classId: '$classId', category: '$category' }, billed: { $sum: { $subtract: ['$amount', '$discount'] } }, collected: { $sum: '$paid' }, invoices: { $sum: 1 } } }, { $sort: { '_id.classId': 1, '_id.category': 1 } }]),
    Feedback.aggregate([{ $match: base }, { $group: { _id: '$classId', count: { $sum: 1 }, averageRating: { $avg: '$rating' }, open: { $sum: { $cond: [{ $eq: ['$status', 'OPEN'] }, 1, 0] } } } }]),
    // per category: feedback that rates several categories counts once in each of them, with that category's own stars
    Feedback.aggregate([{ $match: base },
      { $project: { status: 1, parts: { $cond: [{ $gt: [{ $size: { $ifNull: ['$ratings', []] } }, 0] }, '$ratings', [{ category: '$category', rating: '$rating' }]] } } },
      { $unwind: '$parts' },
      { $group: { _id: '$parts.category', count: { $sum: 1 }, averageRating: { $avg: '$parts.rating' }, open: { $sum: { $cond: [{ $eq: ['$status', 'OPEN'] }, 1, 0] } } } }, { $sort: { count: -1, _id: 1 } }]),
    Attendance.aggregate([{ $match: { ...base, type: 'STUDENT', date: { $gte: from30 } } }, { $unwind: '$records' }, groupTotals(null)]),
    Admission.aggregate([{ $match: base }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Mark.aggregate([
      { $match: base },
      { $lookup: { from: Exam.collection.name, localField: 'examId', foreignField: '_id', as: 'exam' } },
      { $unwind: '$exam' },
      { $match: { 'exam.published': true } },
      { $lookup: { from: Student.collection.name, localField: 'studentId', foreignField: '_id', as: 'student' } },
      { $unwind: '$student' },
      { $match: { 'student.status': 'ACTIVE' } },
      { $addFields: { scheduleItem: { $arrayElemAt: [{ $filter: { input: '$exam.schedule', as: 'item', cond: { $eq: ['$$item.subjectId', '$subjectId'] } } }, 0] } } },
      { $match: { 'scheduleItem.maxMarks': { $gt: 0 } } },
      { $addFields: {
        percentage: { $multiply: [{ $divide: ['$marks', '$scheduleItem.maxMarks'] }, 100] },
        passed: { $gte: ['$marks', { $ifNull: ['$scheduleItem.passMarks', 0] }] },
      } },
      { $group: {
        _id: '$student.classId',
        averagePercentage: { $avg: '$percentage' },
        passRate: { $avg: { $cond: ['$passed', 1, 0] } },
        marksEntered: { $sum: 1 },
        students: { $addToSet: '$studentId' },
        exams: { $addToSet: '$examId' },
      } },
    ]),
    DailyActivity.aggregate([{ $match: { ...base, classId: { $ne: null } } }, { $group: { _id: '$classId', entries: { $sum: 1 } } }]),
    ExtraCurricular.aggregate([{ $match: { ...base, classId: { $ne: null } } }, { $group: { _id: { classId: '$classId', category: '$category' }, entries: { $sum: 1 }, students: { $addToSet: '$studentId' } } }]),
  ]);
  const f = fee[0] || { billed: 0, collected: 0 };
  const attTotal = att[0], total = attTotal?.n || 0;   // marks = people-days; percentage = present sessions / all sessions (forenoon + afternoon)
  const academicByClass = new Map(academicRows.map((row) => [String(row._id), row]));
  const activityByClass = new Map();
  for (const row of dailyActivityRows) activityByClass.set(String(row._id), { dailyActivities: row.entries, achievements: 0, categories: {} });
  for (const row of extraActivityRows) {
    const id = String(row._id.classId);
    const activity = activityByClass.get(id) || { dailyActivities: 0, achievements: 0, categories: {} };
    activity.achievements += row.entries;
    activity.categories[row._id.category || 'OTHER'] = row.entries;
    activityByClass.set(id, activity);
  }
  const activityClassIds = [...activityByClass.keys()];
  const feeClassIds = [...new Set(feeClassRows.map((row) => String(row._id.classId)))];
  const feedbackClassIds = [...new Set(feedbackClassRows.filter((row) => row._id).map((row) => String(row._id)))];
  const reportClassIds = [...new Set([...activityClassIds, ...feeClassIds, ...feedbackClassIds])];
  const reportClasses = await ClassRoom.find({ _id: { $in: reportClassIds }, ...base }).select('name section').lean();
  const classLabels = new Map(reportClasses.map((cls) => [String(cls._id), `${cls.name || '?'}-${cls.section || ''}`]));
  const activitiesByClass = [...activityByClass].map(([id, activity]) => ({
    label: classLabels.get(id) || 'Unknown class',
    ...activity,
  })).sort((a, b) => a.label.localeCompare(b.label));
  const feesByClass = feeClassRows.map((row) => ({
    label: classLabels.get(String(row._id.classId)) || 'Unknown class',
    category: row._id.category || 'FEES',
    billed: row.billed,
    collected: row.collected,
    due: row.billed - row.collected,
    invoices: row.invoices,
  }));
  const feedbackByClass = feedbackClassRows.map((row) => ({
    label: row._id ? classLabels.get(String(row._id)) || 'Unknown class' : 'School-wide',
    count: row.count,
    averageRating: +row.averageRating.toFixed(1),
    open: row.open,
  }));
  const feedbackByCategory = feedbackCategoryRows.map((row) => ({
    category: row._id,
    count: row.count,
    averageRating: +row.averageRating.toFixed(1),
    open: row.open,
  }));
  res.json({ success: true, data: {
    totals: { students, teachers },
    studentsByClass: byClass.map((r) => ({ label: `${r.name || '?'}-${r.section || ''}`, board: r.board, students: r.students })),
    fees: { billed: f.billed, collected: f.collected, due: f.billed - f.collected, collectionRate: f.billed ? +((f.collected / f.billed) * 100).toFixed(1) : 0 },
    feesByClass,
    feedbackByClass,
    feedbackByCategory,
    attendanceLast30Days: { marks: total, presentPercentage: sessionPct(attTotal) },
    admissionsByStatus: Object.fromEntries(adm.map((r) => [r._id, r.n])),
    academicByClass: byClass.map((row) => {
      const academic = academicByClass.get(String(row._id));
      return {
        label: `${row.name || '?'}-${row.section || ''}`,
        students: row.students,
        averagePercentage: academic ? +academic.averagePercentage.toFixed(1) : null,
        passRate: academic ? +(academic.passRate * 100).toFixed(1) : null,
        marksEntered: academic?.marksEntered || 0,
        exams: academic?.exams.length || 0,
      };
    }),
    activitiesByClass,
  } });
});

// ---- Super Admin: dashboard (everything the overview screen shows, from live data)
const pctChange = (now, prev) => (prev > 0 ? +(((now - prev) / prev) * 100).toFixed(1) : null); // null => "no previous data"
const startOfUtcMonth = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export const platformDashboard = asyncHandler(async (req, res) => {
  await syncExpired();
  const range = ['6m', '12m', 'ytd'].includes(req.query.range) ? req.query.range : '12m';
  const now = new Date();
  const monthStart = startOfUtcMonth(now);
  const prevMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const n = range === '6m' ? 6 : range === 'ytd' ? now.getUTCMonth() + 1 : 12;
  const months = lastMonths(n);
  const since = new Date(`${months[0]}-01T00:00:00Z`);
  const in30 = new Date(Date.now() + 30 * 86400000), ago90 = new Date(Date.now() - 90 * 86400000);

  const [schoolsNow, schoolsPrev, schoolsByStatus, studentsNow, studentsPrev, activeNow, activePrev, revenueRows, thisMonthRev, prevMonthRev,
    planRows, recentSchools, recentSubs, expiring, endedRecently, activeSchoolIds] = await Promise.all([
    School.countDocuments(), School.countDocuments({ createdAt: { $lt: monthStart } }),
    School.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Student.countDocuments({ status: 'ACTIVE' }), Student.countDocuments({ status: 'ACTIVE', createdAt: { $lt: monthStart } }),
    Subscription.find({ status: 'ACTIVE', endDate: { $gte: now } }).lean(),
    Subscription.find({ status: { $in: ['ACTIVE', 'EXPIRED', 'CANCELLED'] }, startDate: { $lt: monthStart }, endDate: { $gte: monthStart }, $or: [{ status: { $ne: 'CANCELLED' } }, { cancelledAt: { $gte: monthStart } }] }).lean(),
    Subscription.aggregate([{ $match: { startDate: { $gte: since }, status: { $ne: 'CANCELLED' } } }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$startDate' } }, total: { $sum: '$amount' } } }]),
    Subscription.aggregate([{ $match: { startDate: { $gte: monthStart }, status: { $ne: 'CANCELLED' } } }, { $group: { _id: null, t: { $sum: '$amount' } } }]),
    Subscription.aggregate([{ $match: { startDate: { $gte: prevMonthStart, $lt: monthStart }, status: { $ne: 'CANCELLED' } } }, { $group: { _id: null, t: { $sum: '$amount' } } }]),
    Subscription.aggregate([{ $match: { status: 'ACTIVE', endDate: { $gte: now } } }, { $lookup: { from: 'subscriptionplans', localField: 'planId', foreignField: '_id', as: 'p' } }, { $group: { _id: { $arrayElemAt: ['$p.name', 0] }, n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    School.find().sort({ createdAt: -1 }).limit(5).lean(),
    Subscription.find().sort({ updatedAt: -1 }).limit(10).populate('schoolId', 'name').populate('planId', 'name').lean(),
    Subscription.find({ status: 'ACTIVE', endDate: { $gte: now, $lte: in30 } }).sort({ endDate: 1 }).limit(5).populate('schoolId', 'name').populate('planId', 'name').lean(),
    Subscription.distinct('schoolId', { status: { $in: ['ACTIVE', 'EXPIRED'] }, endDate: { $gte: ago90, $lt: now } }),
    Subscription.distinct('schoolId', { status: 'ACTIVE', endDate: { $gte: now } }),
  ]);

  const mrr = (subs) => Math.round(subs.reduce((t, x) => t + monthlyValue(x), 0));
  const mrrNow = mrr(activeNow), mrrPrev = mrr(activePrev);
  const revThis = thisMonthRev[0]?.t || 0, revPrev = prevMonthRev[0]?.t || 0;
  const activeSet = new Set(activeSchoolIds.map(String));
  const renewed = endedRecently.filter((id) => activeSet.has(String(id))).length;
  const planTotal = planRows.reduce((t, r) => t + r.n, 0);

  // Latest plan + student count for each "recently added" school
  const ids = recentSchools.map((x) => x._id);
  const [latestSubs, studentRows] = await Promise.all([
    Subscription.find({ schoolId: { $in: ids } }).sort({ createdAt: -1 }).populate('planId', 'name').lean(),
    Student.aggregate([{ $match: { schoolId: { $in: ids }, status: 'ACTIVE' } }, { $group: { _id: '$schoolId', n: { $sum: 1 } } }]),
  ]);
  const subOf = (id) => latestSubs.find((x) => String(x.schoolId) === String(id));
  const stuOf = (id) => studentRows.find((x) => String(x._id) === String(id))?.n || 0;

  // Activity feed derived from real records (schools + subscription changes), newest first
  const activity = [
    ...recentSchools.map((x) => ({ type: 'SCHOOL_CREATED', title: 'New school registered', detail: x.name, at: x.createdAt })),
    ...recentSubs.flatMap((x) => {
      const who = `${x.schoolId?.name || 'Unknown school'} · ${x.planId?.name || 'plan'}`;
      const out = [{ type: 'SUBSCRIPTION_ASSIGNED', title: 'Subscription assigned', detail: who, at: x.createdAt }];
      if (x.status === 'CANCELLED') out.push({ type: 'SUBSCRIPTION_CANCELLED', title: 'Subscription cancelled', detail: who, at: x.cancelledAt || x.updatedAt });
      else if (x.status === 'EXPIRED' && x.endedReason === 'EXPIRED') out.push({ type: 'SUBSCRIPTION_EXPIRED', title: 'Subscription expired', detail: who, at: x.endDate });
      return out;
    }),
  ].filter((a) => a.at).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 8);

  const st = Object.fromEntries(schoolsByStatus.map((r) => [r._id, r.n]));
  res.json({ success: true, data: {
    generatedAt: now, range,
    totals: {
      schools: { value: schoolsNow, change: pctChange(schoolsNow, schoolsPrev) },
      activeSubscriptions: { value: activeNow.length, change: pctChange(activeNow.length, activePrev.length) },
      mrr: { value: mrrNow, change: pctChange(mrrNow, mrrPrev) },
      students: { value: studentsNow, change: pctChange(studentsNow, studentsPrev) },
    },
    schoolsByStatus: { ACTIVE: st.ACTIVE || 0, PENDING: st.PENDING || 0, SUSPENDED: st.SUSPENDED || 0 },
    revenue: { thisMonth: revThis, change: pctChange(revThis, revPrev), total: fill(months, revenueRows).reduce((t, r) => t + r.value, 0), byMonth: fill(months, revenueRows) },
    plans: { total: planTotal, items: planRows.map((r) => ({ plan: r._id || 'Unknown', schools: r.n, percent: planTotal ? +((r.n / planTotal) * 100).toFixed(1) : 0 })) },
    renewalRate: endedRecently.length ? +((renewed / endedRecently.length) * 100).toFixed(1) : null,
    expiringSoon: expiring.map((x) => ({ id: x._id, school: x.schoolId?.name, plan: x.planId?.name, endDate: x.endDate, amount: x.amount })),
    recentSchools: recentSchools.map((x) => ({ id: x._id, name: x.name, code: x.code, city: x.city, state: x.state, status: x.status, createdAt: x.createdAt, plan: subOf(x._id)?.planId?.name || null, planStatus: subOf(x._id)?.status || null, students: stuOf(x._id) })),
    activity,
  } });
});

// ---- School Admin: dashboard. Works for every plan; each block only appears if its module is in the plan.
const utcDay = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export const schoolDashboard = asyncHandler(async (req, res) => {
  if (req.query.branchId && !mongoose.isValidObjectId(req.query.branchId)) throw new HttpError(400, 'Invalid branchId.');
  const schoolId = req.user.schoolId;
  // Teachers and school admins only see the blocks for modules their access allows (View ticked).
  const perms = ['TEACHER', 'SCHOOL_ADMIN'].includes(req.user.role) ? await effectiveMatrix(req.user.role, schoolId, req.user._id) : null;
  const has = (m) => req.tenant.modules.has(m) && (!perms || !perms[m] || perms[m].includes('view'));
  const base = { schoolId, ...(req.query.branchId ? { branchId: new mongoose.Types.ObjectId(req.query.branchId) } : {}) };
  const now = new Date(), today = utcDay(now), tomorrow = new Date(+today + 86400000), week = new Date(+today - 6 * 86400000);
  const sub = req.tenant.subscription;

  const [school, plan, studentsAll, branchCount] = await Promise.all([
    School.findById(schoolId).select('name code city state').lean(),
    sub.planId ? mongoose.model('SubscriptionPlan').findById(sub.planId).select('name').lean() : null,
    Student.countDocuments({ schoolId, status: 'ACTIVE' }),
    Branch.countDocuments({ schoolId }),
  ]);
  const out = {
    generatedAt: now,
    school,
    subscription: {
      plan: plan?.name || '—', endDate: sub.endDate, daysLeft: Math.max(0, Math.ceil((new Date(sub.endDate) - now) / 86400000)),
      modules: [...req.tenant.modules],
      usage: { students: studentsAll, maxStudents: sub.maxStudents, branches: branchCount, maxBranches: sub.maxBranches },
    },
  };

  const jobs = {};
  if (has('STUDENTS')) {
    jobs.people = Promise.all([
      Student.countDocuments({ ...base, status: 'ACTIVE' }), ClassRoom.countDocuments(base),
      Student.aggregate([{ $match: { ...base, status: 'ACTIVE' } }, { $group: { _id: '$classId', n: { $sum: 1 } } }, { $lookup: { from: 'classrooms', localField: '_id', foreignField: '_id', as: 'c' } }, { $project: { students: '$n', name: { $arrayElemAt: ['$c.name', 0] }, section: { $arrayElemAt: ['$c.section', 0] } } }, { $sort: { name: 1, section: 1 } }]),
      Student.find({ ...base, status: 'ACTIVE' }).sort({ createdAt: -1 }).limit(5).select('name admissionNo createdAt').lean(),
    ]);
  }
  if (has('TEACHERS')) jobs.teachers = Teacher.countDocuments(base);
  if (has('PARENTS')) jobs.parents = req.user.role !== 'TEACHER'
    ? Parent.countDocuments(base)
    : (async () => {
      const classIds = await teacherClassIds(req);
      if (!classIds?.length) return 0;
      const studentIds = await Student.distinct('_id', { ...base, status: 'ACTIVE', classId: { $in: classIds } });
      return studentIds.length ? Parent.countDocuments({ ...base, studentIds: { $in: studentIds } }) : 0;
    })();
  if (has('STUDENT_ATTENDANCE')) {
    jobs.attendance = Promise.all([
      Attendance.aggregate([{ $match: { ...base, type: 'STUDENT', date: { $gte: today, $lt: tomorrow } } }, { $unwind: '$records' }, groupTotals(null)]),
      Attendance.distinct('classId', { ...base, type: 'STUDENT', date: { $gte: today, $lt: tomorrow } }),
      ClassRoom.countDocuments(base),
      Attendance.aggregate([{ $match: { ...base, type: 'STUDENT', date: { $gte: week, $lt: tomorrow } } }, { $unwind: '$records' }, groupTotals({ $dateToString: { format: '%Y-%m-%d', date: '$date' } })]),
    ]);
  }
  // Sheet 24 Dec #58: staff attendance today (and last 7 days) next to the students' figures
  if (has('STAFF_ATTENDANCE')) {
    jobs.staffAttendance = Promise.all([
      Attendance.aggregate([{ $match: { ...base, type: 'STAFF', date: { $gte: today, $lt: tomorrow } } }, { $unwind: '$records' }, groupTotals(null)]),
      Teacher.countDocuments({ ...base, employmentStatus: { $ne: 'RELIEVED' } }),
      Attendance.aggregate([{ $match: { ...base, type: 'STAFF', date: { $gte: week, $lt: tomorrow } } }, { $unwind: '$records' }, groupTotals({ $dateToString: { format: '%Y-%m-%d', date: '$date' } })]),
    ]);
  }
  if (has('FEES')) {
    const six = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
    jobs.fees = Promise.all([
      FeeInvoice.aggregate([{ $match: base }, { $group: { _id: null, billed: { $sum: { $subtract: ['$amount', '$discount'] } }, collected: { $sum: '$paid' } } }]),
      FeeInvoice.countDocuments({ ...base, status: { $ne: 'PAID' }, dueDate: { $lt: now } }),
      FeeInvoice.aggregate([{ $match: base }, { $unwind: '$payments' }, { $match: { 'payments.paidAt': { $gte: six } } }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$payments.paidAt' } }, total: { $sum: '$payments.amount' } } }]),
      FeeInvoice.aggregate([{ $match: base }, { $unwind: '$payments' }, { $sort: { 'payments.paidAt': -1 } }, { $limit: 5 }, { $lookup: { from: 'students', localField: 'studentId', foreignField: '_id', as: 's' } }, { $project: { amount: '$payments.amount', mode: '$payments.mode', paidAt: '$payments.paidAt', student: { $arrayElemAt: ['$s.name', 0] } } }]),
    ]);
  }
  if (has('ADMISSIONS')) jobs.admissions = Admission.aggregate([{ $match: base }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  if (has('LEAVE')) jobs.leaves = Promise.all([Leave.countDocuments({ ...base, status: 'PENDING' }), Leave.find({ ...base, status: 'PENDING' }).sort({ createdAt: -1 }).limit(5).select('applicantType applicantName fromDate toDate reason').lean()]);
  if (has('EVENTS')) jobs.events = Event.find({ ...base, date: { $gte: today } }).sort({ date: 1 }).limit(5).select('name date').lean();
  if (has('MEETINGS')) jobs.meetings = Meeting.find({ ...base, scheduledAt: { $gte: now } }).sort({ scheduledAt: 1 }).limit(5).select('title scheduledAt link').lean();
  if (has('EXAMS')) jobs.exams = Exam.find({ ...base, startDate: { $gte: today } }).sort({ startDate: 1 }).limit(5).select('name startDate published').lean();
  if (has('NOTIFICATIONS')) {
    const noticeFilter = isSchoolAdminRole(req.user) ? { ...base, source: { $nin: FEE_NOTIFICATION_SOURCES } } : base;
    jobs.notices = Notification.find(noticeFilter).sort({ createdAt: -1 }).limit(5).select('title createdAt audience').lean();
  }
  if (has('INVENTORY')) jobs.lowStock = InventoryItem.find({ ...base, $expr: { $lte: ['$quantity', '$minStock'] } }).limit(5).select('name quantity minStock unit').lean();

  const keys = Object.keys(jobs), vals = await Promise.all(keys.map((k) => jobs[k]));
  const r = Object.fromEntries(keys.map((k, i) => [k, vals[i]]));

  if (r.people) { const [students, classes, byClass, recent] = r.people; out.people = { students, classes, studentsByClass: byClass.map((c) => ({ label: `${c.name || '?'}-${c.section || ''}`, students: c.students })), recentStudents: recent }; }
  if (r.teachers !== undefined) out.teachers = r.teachers;
  if (r.parents !== undefined) out.parents = r.parents;
  if (r.attendance) {
    const [todayRows, markedClasses, classCount, weekRows] = r.attendance;
    const t = todayRows[0] || { n: 0, sessions: 0, full: 0, none: 0 };
    const days = Array.from({ length: 7 }, (_, i) => new Date(+week + i * 86400000).toISOString().slice(0, 10));
    out.attendance = {
      // present / absent = whole-day; partial = present in only one of forenoon / afternoon; percentage counts both sessions
      today: { marked: t.n, present: t.full, absent: t.none, partial: t.n - t.full - t.none, classesMarked: markedClasses.length, classes: classCount, percentage: sessionPct(t) },
      last7Days: days.map((d) => ({ date: d, percentage: sessionPct(weekRows.find((x) => x._id === d)) })),
    };
  }
  if (r.staffAttendance) {
    const [todayRows, staffCount, weekRows] = r.staffAttendance;
    const t = todayRows[0] || { n: 0, sessions: 0, full: 0, none: 0 };
    const days = Array.from({ length: 7 }, (_, i) => new Date(+week + i * 86400000).toISOString().slice(0, 10));
    out.staffAttendance = {
      today: { marked: t.n, present: t.full, absent: t.none, partial: t.n - t.full - t.none, staff: staffCount, percentage: sessionPct(t) },
      last7Days: days.map((d) => ({ date: d, percentage: sessionPct(weekRows.find((x) => x._id === d)) })),
    };
  }
  if (r.fees) {
    const [agg, overdue, monthly, payments] = r.fees, f = agg[0] || { billed: 0, collected: 0 };
    const months = lastMonths(6);
    out.fees = { billed: f.billed, collected: f.collected, due: f.billed - f.collected, collectionRate: f.billed ? +((f.collected / f.billed) * 100).toFixed(1) : 0, overdueInvoices: overdue, byMonth: fill(months, monthly), recentPayments: payments };
  }
  if (r.admissions) { const m = Object.fromEntries(r.admissions.map((x) => [x._id, x.n])); out.admissions = { byStatus: m, pending: (m.APPLIED || 0) + (m.SHORTLISTED || 0) }; }
  if (r.leaves) out.leaves = { pending: r.leaves[0], items: r.leaves[1] };
  if (r.events) out.events = r.events;
  if (r.meetings) out.meetings = r.meetings;
  if (r.exams) out.exams = r.exams;
  if (r.notices) out.notices = r.notices;
  if (r.lowStock) out.lowStock = r.lowStock;
  res.json({ success: true, data: out });
});
