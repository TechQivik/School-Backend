// Transport Logistics: reports (screen + CSV), the AI logistics assistant (computed insights + optional AI answer)
// and the reminder job (document expiry, service due).
import mongoose from 'mongoose';
import { ClassRoom, Student } from '../models/academic.models.js';
import { FeeInvoice, TransportRoute, TransportTrip, TripStudent } from '../models/ops.models.js';
import School from '../models/School.js';
import {
  BoardingScan, FuelLog, SpecialTrip, StaffDuty, TransportExpense, TransportIncident, TransportStaff, Vehicle, VehicleService,
} from '../models/logistics.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { teacherClassIds } from '../utils/teacherScope.js';
import { generate } from '../ai/provider.js';
import { checkLimit, record } from '../ai/ai.controller.js';
import { logisticsSettings, metres, raiseAlert } from './logistics.common.js';

const oidOk = (id) => mongoose.isValidObjectId(id);
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sum = (rows, k) => rows.reduce((a, r) => a + (Number(typeof k === 'function' ? k(r) : r[k]) || 0), 0);
const d10 = (d) => (d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '');
const t5 = (d) => (d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '');
const median = (xs) => { const a = xs.filter((x) => Number.isFinite(x)).sort((p, q) => p - q); if (!a.length) return null; const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const label = (r) => (r ? `${r.name}${r.vehicleNo ? ' · ' + r.vehicleNo : ''}` : '');

function range(req) {
  const to = req.query.to ? new Date(`${req.query.to}T23:59:59+05:30`) : new Date();
  const from = req.query.from ? new Date(`${req.query.from}T00:00:00+05:30`) : new Date(to.getTime() - 30 * 864e5);
  if (isNaN(from) || isNaN(to) || from > to) throw new HttpError(400, 'Choose a valid date range.');
  if (to - from > 400 * 864e5) throw new HttpError(400, 'Choose up to about one year.');
  return { from, to };
}
const classLabel = (c) => (c ? `${c.name}${c.section ? ' ' + c.section : ''}` : '');

// ================================================================================================ reports
export const REPORTS = {
  students: 'Student-wise transport', 'route-students': 'Route-wise student list', 'vehicle-utilisation': 'Vehicle utilisation', trips: 'Trip history',
  fuel: 'Fuel', expenses: 'Expenses', maintenance: 'Maintenance', fees: 'Transport fee collection', boarding: 'Boarding log', incidents: 'Incidents & SOS', duty: 'Driver & attendant attendance',
};
async function buildReport(req, kind) {
  const f = branchFilter(req), { from, to } = range(req);
  const routeF = oidOk(req.query.routeId) ? { routeId: new mongoose.Types.ObjectId(req.query.routeId) } : {};
  const vehF = oidOk(req.query.vehicleId) ? { vehicleId: new mongoose.Types.ObjectId(req.query.vehicleId) } : {};
  const routes = await TransportRoute.find(f).select('name vehicleNo vehicleId stops monthlyFee termFee billingType').lean();
  const rn = (id) => label(routes.find((r) => String(r._id) === String(id)));
  const vehicles = await Vehicle.find(f).lean();
  const vn = (id) => vehicles.find((v) => String(v._id) === String(id))?.regNo || '';
  switch (kind) {
    case 'students': case 'route-students': {
      const sf = { ...f, status: 'ACTIVE', transportRouteId: oidOk(req.query.routeId) ? req.query.routeId : { $ne: null } };
      if (req.user.role === 'TEACHER') sf.classId = { $in: (await teacherClassIds(req)) || [] };   // teachers: their classes only
      const students = await Student.find(sf).select('name admissionNo classId transportRouteId transportStop transportDropStop transportStatus transportFeeApplicable transportFeeAmount').lean();
      const classes = await ClassRoom.find({ _id: { $in: students.map((s) => s.classId) } }).select('name section').lean();
      const cl = (id) => classLabel(classes.find((c) => String(c._id) === String(id)));
      const rows = students.map((s) => { const r = routes.find((x) => String(x._id) === String(s.transportRouteId));
        return { route: label(r), student: s.name, admissionNo: s.admissionNo || '', class: cl(s.classId), pickup: s.transportStop || '', drop: s.transportDropStop || s.transportStop || '', status: s.transportStatus || 'ACTIVE',
          fee: s.transportFeeApplicable === false ? 'Free' : (s.transportFeeAmount ?? (r?.billingType === 'TERM' ? r?.termFee : r?.monthlyFee) ?? '') }; });
      const order = (r) => (routes.find((x) => label(x) === r.route)?.stops || []).map((x) => String(x).toLowerCase()).indexOf(String(r.pickup).toLowerCase());
      rows.sort((a, b) => a.route.localeCompare(b.route) || (kind === 'route-students' ? order(a) - order(b) : 0) || a.student.localeCompare(b.student));
      return { columns: ['route', 'student', 'admissionNo', 'class', 'pickup', 'drop', 'status', 'fee'], rows };
    }
    case 'vehicle-utilisation': {
      const [riders, trips, fuel] = await Promise.all([
        Student.aggregate([{ $match: { schoolId: new mongoose.Types.ObjectId(String(req.user.schoolId)), status: 'ACTIVE', transportRouteId: { $ne: null }, transportStatus: { $ne: 'SUSPENDED' } } }, { $group: { _id: '$transportRouteId', n: { $sum: 1 } } }]),
        TransportTrip.find({ ...f, startedAt: { $gte: from, $lte: to } }).select('routeId startedAt endedAt').lean(),
        FuelLog.find({ ...f, date: { $gte: from, $lte: to } }).select('vehicleId litres amount odometerKm').lean(),
      ]);
      const days = Math.max(1, Math.round((to - from) / 864e5));
      return { columns: ['vehicle', 'type', 'capacity', 'routes', 'students', 'seatUse', 'trips', 'tripsPerDay', 'kmRun', 'status'], rows: vehicles.map((v) => {
        const vr = routes.filter((r) => String(r.vehicleId) === String(v._id)), ids = vr.map((r) => String(r._id));
        const n = riders.filter((x) => ids.includes(String(x._id))).reduce((a, x) => a + x.n, 0), tr = trips.filter((t) => ids.includes(String(t.routeId))).length;
        const odo = fuel.filter((x) => String(x.vehicleId) === String(v._id)).map((x) => x.odometerKm);
        return { vehicle: v.regNo, type: v.type, capacity: v.capacity, routes: vr.map((r) => r.name).join(', '), students: n, seatUse: v.capacity ? `${Math.round((n / v.capacity) * 100)}%` : '', trips: tr, tripsPerDay: money(tr / days), kmRun: odo.length > 1 ? Math.max(...odo) - Math.min(...odo) : '', status: v.status };
      }) };
    }
    case 'trips': {
      const trips = await TransportTrip.find({ ...f, ...routeF, startedAt: { $gte: from, $lte: to } }).sort({ startedAt: -1 }).limit(2000).select('routeId direction startedAt endedAt endReason lateMin reachedSchoolAt').lean();
      const counts = await TripStudent.aggregate([{ $match: { tripId: { $in: trips.map((t) => t._id) } } }, { $group: { _id: { t: '$tripId', s: '$status' }, n: { $sum: 1 } } }]);
      const c = (id, s) => counts.filter((x) => String(x._id.t) === String(id) && s.includes(x._id.s)).reduce((a, x) => a + x.n, 0);
      const special = await SpecialTrip.find({ ...f, ...vehF, date: { $gte: from, $lte: to } }).lean();
      return { columns: ['date', 'route', 'trip', 'started', 'ended', 'minutes', 'lateMin', 'boarded', 'missed', 'endedBy'], rows: [
        ...trips.map((t) => ({ date: d10(t.startedAt), route: rn(t.routeId), trip: t.direction === 'TO_SCHOOL' ? 'Morning pickup' : 'Afternoon drop', started: t5(t.startedAt), ended: t5(t.endedAt),
          minutes: t.endedAt ? Math.round((new Date(t.endedAt) - new Date(t.startedAt)) / 6e4) : '', lateMin: t.lateMin ?? '', boarded: c(t._id, ['PICKED_UP', 'DROPPED']), missed: c(t._id, ['MISSED']), endedBy: t.endReason || '' })),
        ...special.map((s) => ({ date: d10(s.date), route: vn(s.vehicleId), trip: `Special: ${s.title}`, started: t5(s.startedAt) || s.startTime || '', ended: t5(s.endedAt) || s.returnTime || '',
          minutes: s.startedAt && s.endedAt ? Math.round((new Date(s.endedAt) - new Date(s.startedAt)) / 6e4) : '', lateMin: '', boarded: (s.studentIds || []).length || s.expectedStudents || '', missed: '', endedBy: s.status })),
      ] };
    }
    case 'fuel': {
      const rows = await FuelLog.find({ ...f, ...vehF, date: { $gte: from, $lte: to } }).sort({ date: -1 }).lean();
      return { columns: ['date', 'vehicle', 'litres', 'pricePerLitre', 'amount', 'odometerKm', 'kmpl', 'abnormal', 'station', 'billNo'], rows: rows.map((r) => ({ date: d10(r.date), vehicle: vn(r.vehicleId), litres: r.litres, pricePerLitre: r.pricePerLitre ?? '', amount: r.amount, odometerKm: r.odometerKm, kmpl: r.kmpl ?? '', abnormal: r.abnormal ? 'Yes' : '', station: r.station || '', billNo: r.billNo || '' })),
        totals: { litres: money(sum(rows, 'litres')), amount: money(sum(rows, 'amount')) } };
    }
    case 'expenses': {
      const [exp, fuel, svc] = await Promise.all([TransportExpense.find({ ...f, ...vehF, date: { $gte: from, $lte: to } }).lean(), FuelLog.find({ ...f, ...vehF, date: { $gte: from, $lte: to } }).lean(), VehicleService.find({ ...f, ...vehF, status: 'DONE', date: { $gte: from, $lte: to } }).lean()]);
      const rows = [
        ...fuel.map((x) => ({ date: d10(x.date), category: 'FUEL', vehicle: vn(x.vehicleId), amount: x.amount, note: `${x.litres} L${x.station ? ' · ' + x.station : ''}`, source: 'Fuel log' })),
        ...svc.map((x) => ({ date: d10(x.date), category: 'REPAIR', vehicle: vn(x.vehicleId), amount: x.cost || 0, note: `${x.type}${x.vendor ? ' · ' + x.vendor : ''}`, source: 'Maintenance' })),
        ...exp.map((x) => ({ date: d10(x.date), category: x.category, vehicle: vn(x.vehicleId), amount: x.amount, note: [x.paidTo, x.note].filter(Boolean).join(' · '), source: 'Expense' })),
      ].sort((a, b) => b.date.localeCompare(a.date));
      const byMonth = {}; for (const r of rows) { const m = r.date.slice(0, 7); byMonth[m] ||= {}; byMonth[m][r.category] = money((byMonth[m][r.category] || 0) + r.amount); byMonth[m].TOTAL = money((byMonth[m].TOTAL || 0) + r.amount); }
      const byCategory = {}; for (const r of rows) byCategory[r.category] = money((byCategory[r.category] || 0) + r.amount);
      return { columns: ['date', 'category', 'vehicle', 'amount', 'note', 'source'], rows, totals: { amount: money(sum(rows, 'amount')), byCategory, byMonth } };
    }
    case 'maintenance': {
      const rows = await VehicleService.find({ ...f, ...vehF, date: { $gte: from, $lte: to } }).sort({ date: -1 }).lean();
      return { columns: ['date', 'vehicle', 'type', 'status', 'odometerKm', 'cost', 'vendor', 'nextDueDate', 'nextDueKm', 'description'], rows: rows.map((r) => ({ date: d10(r.date), vehicle: vn(r.vehicleId), type: r.type, status: r.status, odometerKm: r.odometerKm ?? '', cost: r.cost || 0, vendor: r.vendor || '', nextDueDate: d10(r.nextDueDate), nextDueKm: r.nextDueKm ?? '', description: r.description || '' })), totals: { cost: money(sum(rows, 'cost')) } };
    }
    case 'fees': {
      const inv = await FeeInvoice.find({ ...f, category: 'TRANSPORT', ...(oidOk(req.query.routeId) ? { routeId: req.query.routeId } : {}), createdAt: { $gte: from, $lte: to } }).select('studentId routeId title amount discount paid status dueDate').lean();
      const st = await Student.find({ _id: { $in: inv.map((i) => i.studentId) } }).select('name admissionNo').lean();
      const sn = (id) => st.find((s) => String(s._id) === String(id));
      const rows = inv.map((i) => ({ student: sn(i.studentId)?.name || '', admissionNo: sn(i.studentId)?.admissionNo || '', route: rn(i.routeId), invoice: i.title || '', amount: money((i.amount || 0) - (i.discount || 0)), paid: i.paid || 0, balance: money((i.amount || 0) - (i.discount || 0) - (i.paid || 0)), status: i.status, due: d10(i.dueDate) }));
      return { columns: ['student', 'admissionNo', 'route', 'invoice', 'amount', 'paid', 'balance', 'status', 'due'], rows, totals: { billed: money(sum(rows, 'amount')), collected: money(sum(rows, 'paid')), outstanding: money(sum(rows, 'balance')) } };
    }
    case 'boarding': {
      const rows = await BoardingScan.find({ ...f, ...routeF, at: { $gte: from, $lte: to } }).sort({ at: -1 }).limit(5000).lean();
      return { columns: ['date', 'time', 'route', 'student', 'method', 'action', 'result'], rows: rows.map((r) => ({ date: d10(r.at), time: t5(r.at), route: rn(r.routeId), student: r.studentName || '', method: r.method, action: r.action || '', result: r.result })) };
    }
    case 'incidents': {
      const rows = await TransportIncident.find({ ...f, ...routeF, createdAt: { $gte: from, $lte: to } }).sort({ createdAt: -1 }).lean();
      return { columns: ['date', 'time', 'type', 'severity', 'status', 'route', 'vehicle', 'reportedBy', 'description', 'resolvedAt'], rows: rows.map((r) => ({ date: d10(r.createdAt), time: t5(r.createdAt), type: r.type, severity: r.severity, status: r.status, route: rn(r.routeId), vehicle: vn(r.vehicleId), reportedBy: `${r.reporterName || ''} (${String(r.reporterRole || '').toLowerCase()})`, description: r.description || '', resolvedAt: r.resolvedAt ? `${d10(r.resolvedAt)} ${t5(r.resolvedAt)}` : '' })) };
    }
    case 'duty': {
      const marks = await StaffDuty.find({ ...f, date: { $gte: d10(from), $lte: d10(to) } }).lean();
      const staff = await TransportStaff.find(f).select('name kind').lean();
      return { columns: ['name', 'role', 'present', 'halfDay', 'absent', 'leave'], rows: staff.map((s) => { const m = marks.filter((x) => String(x.staffId) === String(s._id)); const n = (k) => m.filter((x) => x.status === k).length;
        return { name: s.name, role: s.kind === 'DRIVER' ? 'Driver' : 'Attendant', present: n('PRESENT'), halfDay: n('HALF_DAY'), absent: n('ABSENT'), leave: n('LEAVE') }; }) };
    }
    default: throw new HttpError(404, 'Unknown report.');
  }
}
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
export const report = asyncHandler(async (req, res) => {
  const kind = req.params.kind;
  if (!REPORTS[kind]) throw new HttpError(404, 'Unknown report.');
  if (req.user.role === 'TEACHER' && !['students', 'route-students'].includes(kind)) throw new HttpError(403, 'Teachers can see the student transport lists only.');
  const out = await buildReport(req, kind);
  if (req.query.format === 'csv') {
    const lines = [out.columns.join(','), ...out.rows.map((r) => out.columns.map((c) => csvCell(r[c])).join(','))];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="transport-${kind}-${d10(new Date())}.csv"`);
    return res.send('\uFEFF' + lines.join('\r\n'));
  }
  res.json({ success: true, data: { title: REPORTS[kind], ...out } });
});
export const reportList = (_req, res) => res.json({ success: true, data: { items: Object.entries(REPORTS).map(([key, title]) => ({ key, title })) } });

// ================================================================================================ AI logistics assistant
const pathKm = (pts) => { let m = 0; for (let i = 1; i < pts.length; i++) m += metres(pts[i - 1], pts[i]); return m / 1000; };
/** Stop order that keeps the bus on the shortest road-free path (nearest neighbour + 2-opt), first stop fixed. */
export function optimiseOrder(pts, end = null) {
  if (pts.length < 3) return pts.map((_, i) => i);
  const n = pts.length, left = new Set([...Array(n).keys()].slice(1)), order = [0];
  while (left.size) { const last = pts[order.at(-1)]; let best = null, bd = Infinity; for (const i of left) { const d = metres(last, pts[i]); if (d < bd) { bd = d; best = i; } } order.push(best); left.delete(best); }
  const len = (o) => pathKm([...o.map((i) => pts[i]), ...(end ? [end] : [])]);
  let improved = true, guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 1; i < n - 1; i++) for (let k = i + 1; k < n; k++) {
      const next = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
      if (len(next) + 1e-6 < len(order)) { order.splice(0, n, ...next); improved = true; }
    }
  }
  return order;
}
export async function insightsFor(req) {
  const f = branchFilter(req), since = new Date(Date.now() - 90 * 864e5);
  const [routes, vehicles, school, trips, fuel, services, expenses, riders, incidents] = await Promise.all([
    TransportRoute.find({ ...f, status: { $ne: 'INACTIVE' } }).lean(), Vehicle.find(f).lean(), School.findById(req.user.schoolId).select('location').lean(),
    TransportTrip.find({ ...f, status: 'ENDED', startedAt: { $gte: since } }).select('routeId direction startedAt endedAt reachedSchoolAt lateMin').lean(),
    FuelLog.find({ ...f, date: { $gte: new Date(Date.now() - 180 * 864e5) } }).sort({ date: 1 }).lean(),
    VehicleService.find(f).sort({ date: 1 }).lean(), TransportExpense.find({ ...f, date: { $gte: since } }).lean(),
    Student.aggregate([{ $match: { schoolId: new mongoose.Types.ObjectId(String(req.user.schoolId)), status: 'ACTIVE', transportRouteId: { $ne: null }, transportStatus: { $ne: 'SUSPENDED' } } }, { $group: { _id: '$transportRouteId', n: { $sum: 1 } } }]),
    TransportIncident.find({ ...f, createdAt: { $gte: since } }).select('type vehicleId').lean(),
  ]);
  const st = await logisticsSettings(req.user.schoolId);
  const recs = [];
  // 1. route optimisation (stops with map places)
  const routeOpt = routes.map((r) => {
    const named = (r.stops || []).map((name) => ({ name, p: (r.stopPoints || []).find((x) => String(x.name).toLowerCase() === String(name).toLowerCase()) })).filter((x) => x.p);
    if (named.length < 3) return { route: label(r), stops: (r.stops || []).length, mapped: named.length, note: 'Pin at least 3 stops on the map to optimise.' };
    const pts = named.map((x) => x.p), end = school?.location?.lat ? school.location : null;
    const current = pathKm([...pts, ...(end ? [end] : [])]), order = optimiseOrder(pts, end), best = pathKm([...order.map((i) => pts[i]), ...(end ? [end] : [])]);
    const saving = money(current - best), changed = order.some((v, i) => v !== i);
    if (changed && saving >= 0.3) recs.push(`Re-order the stops of ${r.name}: about ${saving} km shorter each way (≈${money(saving * 2 * 22)} km a month).`);
    return { route: label(r), stops: named.length, currentKm: money(current), optimisedKm: money(best), savingKm: changed ? saving : 0, suggestedOrder: order.map((i) => named[i].name) };
  });
  // 2. traffic-aware ETA: trip time by route, direction and start-time slot (median of the last 90 days)
  const eta = routes.flatMap((r) => ['TO_SCHOOL', 'FROM_SCHOOL'].map((dir) => {
    const done = trips.filter((t) => String(t.routeId) === String(r._id) && t.direction === dir).map((t) => ({ min: ((t.direction === 'TO_SCHOOL' ? t.reachedSchoolAt || t.endedAt : t.endedAt) - t.startedAt) / 6e4, at: t.startedAt, wd: new Date(t.startedAt).getDay(), late: t.lateMin || 0 }))
      .filter((x) => x.min > 3 && x.min < 240);
    if (!done.length) return null;
    const byDay = {}; for (const x of done) (byDay[x.wd] ||= []).push(x.min);
    const days = Object.entries(byDay).map(([wd, xs]) => ({ day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wd], minutes: Math.round(median(xs)) }));
    const worst = days.sort((a, b) => b.minutes - a.minutes)[0], typical = Math.round(median(done.map((x) => x.min)));
    const recent = Math.round(median(done.slice(-5).map((x) => x.min)));
    if (worst && worst.minutes > typical * 1.2) recs.push(`${r.name} (${dir === 'TO_SCHOOL' ? 'morning' : 'afternoon'}) takes ${worst.minutes} min on ${worst.day} vs ${typical} min usually – start ${worst.minutes - typical} min earlier that day.`);
    return { route: label(r), trip: dir === 'TO_SCHOOL' ? 'Morning' : 'Afternoon', trips: done.length, typicalMin: typical, recentMin: recent, predictedNextMin: Math.round((typical + recent) / 2), avgLateStartMin: Math.round(done.reduce((a, x) => a + x.late, 0) / done.length), slowestDay: worst || null };
  }).filter(Boolean));
  // 3. fuel efficiency
  const fuelEff = vehicles.map((v) => {
    const logs = fuel.filter((x) => String(x.vehicleId) === String(v._id)), k = logs.map((x) => x.kmpl).filter(Number.isFinite);
    if (!logs.length) return null;
    const odo = logs.map((x) => x.odometerKm), km = odo.length > 1 ? Math.max(...odo) - Math.min(...odo) : 0, cost = sum(logs, 'amount');
    const avg = k.length ? money(k.reduce((a, x) => a + x, 0) / k.length) : null, last = k.at(-1) ?? null;
    if (avg && v.expectedKmpl && avg < v.expectedKmpl * 0.85) recs.push(`${v.regNo} gives ${avg} km/l against the expected ${v.expectedKmpl} – check tyres, air filter and driving style.`);
    if (logs.filter((x) => x.abnormal).length >= 2) recs.push(`${v.regNo} had ${logs.filter((x) => x.abnormal).length} abnormal fuel fills – verify the bills and the odometer.`);
    return { vehicle: v.regNo, fills: logs.length, litres: money(sum(logs, 'litres')), cost: money(cost), avgKmpl: avg, lastKmpl: last, expectedKmpl: v.expectedKmpl ?? null, costPerKm: km ? money((cost - (logs[0]?.amount || 0)) / km) : null, abnormalFills: logs.filter((x) => x.abnormal).length };
  }).filter(Boolean);
  // 4. utilisation
  const util = vehicles.filter((v) => v.status !== 'INACTIVE').map((v) => {
    const vr = routes.filter((r) => String(r.vehicleId) === String(v._id)), n = riders.filter((x) => vr.some((r) => String(r._id) === String(x._id))).reduce((a, x) => a + x.n, 0);
    const pct = v.capacity ? Math.round((n / v.capacity) * 100) : 0;
    if (!vr.length) recs.push(`${v.regNo} has no route – use it as the standby vehicle, for special trips, or reduce the fleet.`);
    else if (pct > 100) recs.push(`${v.regNo} is over capacity (${n}/${v.capacity}) – move students to another route or use a bigger vehicle.`);
    else if (pct < 40 && v.capacity >= 20) recs.push(`${v.regNo} is only ${pct}% full – consider merging its route with a nearby one.`);
    return { vehicle: v.regNo, capacity: v.capacity, students: n, seatUsePct: pct, routes: vr.map((r) => r.name) };
  });
  // 5. maintenance prediction (km per day from fuel logs, gap between services)
  const maint = vehicles.map((v) => {
    const s = services.filter((x) => String(x.vehicleId) === String(v._id) && x.status === 'DONE' && ['SERVICE', 'INSPECTION'].includes(x.type));
    const logs = fuel.filter((x) => String(x.vehicleId) === String(v._id));
    const kmPerDay = logs.length > 1 ? (logs.at(-1).odometerKm - logs[0].odometerKm) / Math.max(1, (new Date(logs.at(-1).date) - new Date(logs[0].date)) / 864e5) : null;
    const gaps = s.slice(1).map((x, i) => (new Date(x.date) - new Date(s[i].date)) / 864e5), kmGaps = s.slice(1).map((x, i) => (x.odometerKm || 0) - (s[i].odometerKm || 0)).filter((x) => x > 0);
    const last = s.at(-1); if (!last) return { vehicle: v.regNo, lastService: null, note: 'No service recorded yet.' };
    const everyDays = median(gaps) || 90, everyKm = median(kmGaps) || 5000;
    const byDate = new Date(new Date(last.date).getTime() + everyDays * 864e5);
    const byKm = kmPerDay && last.odometerKm ? new Date(new Date(last.date).getTime() + (everyKm / kmPerDay) * 864e5) : null;
    const due = last.nextDueDate ? new Date(last.nextDueDate) : (byKm && byKm < byDate ? byKm : byDate);
    const inDays = Math.round((due - Date.now()) / 864e5);
    if (inDays <= 14) recs.push(`${v.regNo}: next service ${inDays < 0 ? 'overdue by ' + -inDays + ' days' : 'due in ' + inDays + ' days'} – book it now.`);
    return { vehicle: v.regNo, lastService: d10(last.date), kmPerDay: kmPerDay ? Math.round(kmPerDay) : null, predictedDue: d10(due), inDays, breakdowns90d: incidents.filter((x) => x.type === 'BREAKDOWN' && String(x.vehicleId) === String(v._id)).length };
  });
  // 6. cost analysis (last 90 days)
  const svcCost = sum(services.filter((x) => x.status === 'DONE' && new Date(x.date) >= since), 'cost'), fuelCost = sum(fuel.filter((x) => new Date(x.date) >= since), 'amount');
  const other = sum(expenses.filter((x) => x.category !== 'FUEL'), 'amount'), riderCount = riders.reduce((a, x) => a + x.n, 0), total = fuelCost + svcCost + other;
  const cost = { periodDays: 90, fuel: money(fuelCost), maintenance: money(svcCost), other: money(other), total: money(total), perStudentPerMonth: riderCount ? money(total / 3 / riderCount) : null, students: riderCount };
  const fees = await FeeInvoice.find({ ...f, category: 'TRANSPORT', createdAt: { $gte: since } }).select('amount discount paid').lean();
  cost.feesBilled = money(sum(fees, (i) => (i.amount || 0) - (i.discount || 0))); cost.feesCollected = money(sum(fees, 'paid'));
  if (cost.feesBilled && total > cost.feesBilled) recs.push(`Transport costs (₹${cost.total}) are above the transport fees billed (₹${cost.feesBilled}) in 90 days – review the fee or the routes.`);
  const expiringSoon = vehicles.flatMap((v) => (v.documents || []).filter((d) => d.expiresOn && new Date(d.expiresOn) < new Date(Date.now() + st.expiryAlertDays * 864e5)).map((d) => `${v.regNo} ${d.type}`));
  if (expiringSoon.length) recs.push(`Renew soon: ${expiringSoon.slice(0, 5).join(', ')}${expiringSoon.length > 5 ? ' …' : ''}.`);
  return { generatedAt: new Date().toISOString(), routeOptimisation: routeOpt, eta, fuelEfficiency: fuelEff, utilisation: util, maintenance: maint, cost, recommendations: recs.slice(0, 20) };
}
export const aiInsights = asyncHandler(async (req, res) => res.json({ success: true, data: await insightsFor(req) }));
export const aiAsk = asyncHandler(async (req, res) => {
  const question = String(req.body?.question || '').trim().slice(0, 500);
  if (question.length < 3) throw new HttpError(400, 'Type your question.');
  const facts = await insightsFor(req);
  let answer = null, aiError = null;
  try {
    await checkLimit(req);
    answer = await generate([
      { role: 'system', content: `You are Qivi, the school's transport logistics assistant for the transport manager. Answer only from this data (JSON). Be practical: short bullets, numbers with units (km, minutes, ₹, km/l), most useful first, under 180 words. If the data does not cover the question, say what to record (fuel logs, services, stop map pins, trips). Never invent numbers.\nDATA: ${JSON.stringify(facts).slice(0, 14000)}` },
      { role: 'user', content: question },
    ], { maxTokens: 700, temperature: 0.2 });
    await record(req, 'LOGISTICS_AI');
  } catch (e) { aiError = e?.message || 'AI is not available right now.'; }
  res.json({ success: true, data: { answer, aiError, recommendations: facts.recommendations } });
});

// ================================================================================================ reminders (called from the minute job, works at most hourly)
let lastRun = 0;
export async function checkLogisticsDue(now = new Date(), force = false) {
  if (!force && Date.now() - lastRun < 55 * 60 * 1000) return { skipped: true };
  lastRun = Date.now();
  const out = { expiry: 0, service: 0 };
  const schoolIds = [...new Set([...(await Vehicle.distinct('schoolId')), ...(await TransportStaff.distinct('schoolId'))].map(String))];
  for (const schoolId of schoolIds) {
    const st = await logisticsSettings(schoolId), soon = new Date(now.getTime() + st.expiryAlertDays * 864e5);
    const check = async (branchId, what, docType, expiresOn, ref) => {
      if (!expiresOn) return;
      const exp = new Date(expiresOn); if (exp > soon) return;
      const expired = exp < now, stage = expired ? 'expired' : 'soon';
      const a = await raiseAlert(schoolId, branchId, { type: 'DOC_EXPIRY', ...ref, message: `${what}: ${docType} ${expired ? 'expired on' : 'expires on'} ${d10(exp)}`, at: now, key: `exp:${Object.values(ref)[0]}:${docType}:${d10(exp)}:${stage}` },
        { notifyText: [`${expired ? '⛔' : '📄'} ${docType.replace(/_/g, ' ').toLowerCase()} ${expired ? 'expired' : 'expiring'}: ${what}`, `${expired ? 'Expired on' : 'Expires on'} ${d10(exp)}. Renew it and update Logistics.`] });
      if (a) out.expiry++;
    };
    for (const v of await Vehicle.find({ schoolId, status: { $ne: 'INACTIVE' } }).lean()) for (const d of v.documents || []) await check(v.branchId, v.regNo, d.type || 'DOCUMENT', d.expiresOn, { vehicleId: v._id });
    for (const s of await TransportStaff.find({ schoolId, status: 'ACTIVE' }).lean()) {
      await check(s.branchId, s.name, 'DRIVING_LICENCE', s.kind === 'DRIVER' ? s.licenceExpiry : null, { staffId: s._id });
      for (const d of s.documents || []) await check(s.branchId, s.name, d.type || 'DOCUMENT', d.expiresOn, { staffId: s._id });
    }
    const svcSoon = new Date(now.getTime() + st.serviceAlertDays * 864e5);
    const vehicles = await Vehicle.find({ schoolId }).select('regNo odometerKm branchId').lean();
    for (const s of await VehicleService.find({ schoolId, $or: [{ status: 'SCHEDULED', date: { $lte: svcSoon } }, { status: 'DONE', $or: [{ nextDueDate: { $lte: svcSoon } }, { nextDueKm: { $gt: 0 } }] }] }).lean()) {
      const v = vehicles.find((x) => String(x._id) === String(s.vehicleId)); if (!v) continue;
      let why = null;
      if (s.status === 'SCHEDULED') why = `${s.type.toLowerCase()} on ${d10(s.date)}`;
      else if (s.nextDueDate && new Date(s.nextDueDate) <= svcSoon) why = `next ${s.type.toLowerCase()} due ${d10(s.nextDueDate)}`;
      else if (s.nextDueKm && v.odometerKm && s.nextDueKm - v.odometerKm <= 500) why = `next service at ${s.nextDueKm} km (now ${v.odometerKm} km)`;
      if (!why) continue;
      if (s.status === 'DONE' && await VehicleService.exists({ schoolId, vehicleId: s.vehicleId, date: { $gt: s.date }, status: { $in: ['DONE', 'SCHEDULED', 'IN_PROGRESS'] } })) continue;   // already booked / done since
      const a = await raiseAlert(schoolId, v.branchId, { type: 'SERVICE_DUE', vehicleId: v._id, message: `${v.regNo}: ${why}`, at: now, key: `svc:${s._id}:${s.status}` }, { notifyText: [`🔧 Service due: ${v.regNo}`, why] });
      if (a) out.service++;
    }
  }
  return out;
}
