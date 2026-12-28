// Transport Logistics add-on (module LOGISTICS). Builds on the Transport module: routes, stops, live trips, pickup / drop marks,
// parent alerts and transport fees stay there; this adds vehicles, crew, fuel, maintenance, expenses, special trips, boarding
// cards, incidents / SOS, parent requests, safety alerts, a dashboard, reports and the AI logistics assistant.
import crypto from 'crypto';
import mongoose from 'mongoose';
import { Parent, Student } from '../models/academic.models.js';
import { FeeInvoice, TransportAssignment, TransportRoute, TransportTrip, TripStudent } from '../models/ops.models.js';
import User from '../models/User.js';
import {
  BoardingScan, FuelLog, LogisticsAlert, LogisticsAudit, LogisticsSettings, SpecialTrip, StaffDuty, TransportCard, TransportExpense,
  TransportIncident, TransportRequest, TransportStaff, Vehicle, VehicleService,
} from '../models/logistics.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import { loadFamily } from '../utils/family.js';
import { readToken } from '../utils/qr.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { markStudent, routeRiders } from './transport.alerts.js';
import { recordAssignment } from './transport.controller.js';
import { LM, audit, logisticsSettings, managerIds, notify, notifyManagers, routeOfCrew } from './logistics.common.js';

const oidOk = (id) => mongoose.isValidObjectId(id);
const isManager = (req) => isSchoolAdminRole(req.user) || req.user.role === 'TRANSPORT_MANAGER';
const scope = (req) => branchFilter(req);
const day = (d = new Date()) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });   // YYYY-MM-DD India
const startOfMonth = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1);
const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const label = (route) => (route ? `${route.name}${route.vehicleNo ? ' · ' + route.vehicleNo : ''}` : '');

// ================================================================================================ dashboard
export const dashboard = asyncHandler(async (req, res) => {
  const f = scope(req), now = new Date(), in30 = new Date(Date.now() + 30 * 864e5), month = startOfMonth(now);
  const [vehicles, staff, routes, activeTrips, riders, fuel, services, expenses, incidents, requests, alerts, fees, todayDuty] = await Promise.all([
    Vehicle.find(f).select('regNo status capacity documents type').lean(),
    TransportStaff.find({ ...f, status: 'ACTIVE' }).select('kind name licenceExpiry documents').lean(),
    TransportRoute.find({ ...f, status: { $ne: 'INACTIVE' } }).select('name vehicleNo vehicleId driverUserId attendantUserId').lean(),
    TransportTrip.find({ ...f, status: 'ACTIVE' }).select('routeId direction startedAt last').lean(),
    Student.countDocuments({ ...f, status: 'ACTIVE', transportRouteId: { $ne: null }, transportStatus: { $ne: 'SUSPENDED' } }),
    FuelLog.find({ ...f, date: { $gte: month } }).select('amount litres abnormal').lean(),
    VehicleService.find({ ...f, $or: [{ date: { $gte: month } }, { status: { $in: ['SCHEDULED', 'IN_PROGRESS'] } }] }).select('status cost date nextDueDate').lean(),
    TransportExpense.find({ ...f, date: { $gte: month } }).select('amount category').lean(),
    TransportIncident.find({ ...f, status: { $ne: 'RESOLVED' } }).sort({ createdAt: -1 }).limit(5).lean(),
    TransportRequest.countDocuments({ ...f, status: 'PENDING' }),
    LogisticsAlert.find({ ...f, acknowledged: false }).sort({ at: -1 }).limit(8).lean(),
    FeeInvoice.find({ ...f, category: 'TRANSPORT' }).select('amount discount paid').lean(),
    StaffDuty.find({ ...f, date: day() }).select('status').lean(),
  ]);
  const expiring = [];
  for (const v of vehicles) for (const d of v.documents || []) if (d.expiresOn && new Date(d.expiresOn) <= in30) expiring.push({ what: `${v.regNo} · ${d.type}`, expiresOn: d.expiresOn, expired: new Date(d.expiresOn) < now });
  for (const s of staff) {
    if (s.licenceExpiry && new Date(s.licenceExpiry) <= in30) expiring.push({ what: `${s.name} · Driving licence`, expiresOn: s.licenceExpiry, expired: new Date(s.licenceExpiry) < now });
    for (const d of s.documents || []) if (d.expiresOn && new Date(d.expiresOn) <= in30) expiring.push({ what: `${s.name} · ${d.type}`, expiresOn: d.expiresOn, expired: new Date(d.expiresOn) < now });
  }
  expiring.sort((a, b) => new Date(a.expiresOn) - new Date(b.expiresOn));
  const byStatus = Object.fromEntries(['AVAILABLE', 'ON_TRIP', 'MAINTENANCE', 'BREAKDOWN', 'INACTIVE'].map((k) => [k, vehicles.filter((v) => v.status === k).length]));
  const seats = sum(vehicles.filter((v) => v.status !== 'INACTIVE'), 'capacity');
  const billed = fees.reduce((a, i) => a + (i.amount || 0) - (i.discount || 0), 0), collected = sum(fees, 'paid');
  const routeName = new Map(routes.map((r) => [String(r._id), label(r)]));
  const monthCost = { fuel: money(sum(fuel, 'amount')), maintenance: money(sum(services.filter((s) => s.status === 'DONE' && new Date(s.date) >= month), 'cost')), other: money(sum(expenses.filter((e) => e.category !== 'FUEL'), 'amount')) };
  res.json({ success: true, data: {
    vehicles: { total: vehicles.length, ...byStatus, seats },
    staff: { drivers: staff.filter((s) => s.kind === 'DRIVER').length, attendants: staff.filter((s) => s.kind === 'ATTENDANT').length,
      presentToday: todayDuty.filter((d) => ['PRESENT', 'HALF_DAY'].includes(d.status)).length, absentToday: todayDuty.filter((d) => ['ABSENT', 'LEAVE'].includes(d.status)).length },
    routes: { active: routes.length, withoutVehicle: routes.filter((r) => !r.vehicleId).length, withoutDriver: routes.filter((r) => !r.driverUserId).length },
    trips: { activeNow: activeTrips.length, live: activeTrips.map((t) => ({ _id: t._id, route: routeName.get(String(t.routeId)) || '', direction: t.direction, startedAt: t.startedAt, last: t.last || null })) },
    students: { travelling: riders, seatUse: seats ? Math.round((riders / seats) * 100) : null },
    month: { ...monthCost, total: money(monthCost.fuel + monthCost.maintenance + monthCost.other), litres: money(sum(fuel, 'litres')), abnormalFuel: fuel.filter((x) => x.abnormal).length },
    maintenance: { open: services.filter((s) => ['SCHEDULED', 'IN_PROGRESS'].includes(s.status)).length, dueSoon: services.filter((s) => s.status === 'SCHEDULED' && new Date(s.date) <= new Date(Date.now() + 7 * 864e5)).length },
    fees: { billed: money(billed), collected: money(collected), outstanding: money(billed - collected), invoices: fees.length },
    expiring: expiring.slice(0, 12), expiringCount: expiring.length,
    incidents: incidents.map((i) => ({ _id: i._id, type: i.type, status: i.status, severity: i.severity, at: i.createdAt, description: i.description, reporterName: i.reporterName })),
    pendingRequests: requests, alerts,
  } });
});

// ================================================================================================ settings
const SETTING_KEYS = ['speedLimitKmh', 'deviationMeters', 'expiryAlertDays', 'serviceAlertDays', 'fuelAlertPct', 'gpsSource', 'autoNotifyParentsOnBreakdown', 'transportDeskPhone'];
export const getSettings = asyncHandler(async (req, res) => {
  const s = await logisticsSettings(req.user.schoolId);
  res.json({ success: true, data: { settings: { ...s, deviceKeyHash: undefined, hasDeviceKey: !!(await LogisticsSettings.exists({ schoolId: req.user.schoolId, deviceKeyHash: { $exists: true, $ne: '' } })),
    deviceUrls: { gps: `/api/v1/logistics-device/${req.user.schoolId}/gps`, rfid: `/api/v1/logistics-device/${req.user.schoolId}/rfid` } } } });
});
export const saveSettings = asyncHandler(async (req, res) => {
  const b = req.body || {}, set = {};
  const num = (k, lo, hi) => { if (b[k] === undefined) return; const n = Number(b[k]); if (!Number.isFinite(n) || n < lo || n > hi) throw new HttpError(400, `${k} must be between ${lo} and ${hi}.`); set[k] = n; };
  num('speedLimitKmh', 20, 120); num('deviationMeters', 100, 5000); num('expiryAlertDays', 1, 120); num('serviceAlertDays', 1, 60); num('fuelAlertPct', 5, 80);
  if (b.gpsSource !== undefined) { if (!['PHONE', 'DEVICE', 'BOTH'].includes(b.gpsSource)) throw new HttpError(400, 'GPS source must be PHONE, DEVICE or BOTH.'); set.gpsSource = b.gpsSource; }
  if (b.autoNotifyParentsOnBreakdown !== undefined) set.autoNotifyParentsOnBreakdown = !!b.autoNotifyParentsOnBreakdown;
  if (b.transportDeskPhone !== undefined) { const p = String(b.transportDeskPhone || '').trim(); if (p && !/^[+\d][\d\s-]{6,16}$/.test(p)) throw new HttpError(400, 'Enter a valid transport desk phone.'); set.transportDeskPhone = p; }
  if (b.boarding) set.boarding = { qr: b.boarding.qr !== false, rfid: !!b.boarding.rfid, nfc: !!b.boarding.nfc };
  if (b.emergencyContacts !== undefined) {
    if (!Array.isArray(b.emergencyContacts) || b.emergencyContacts.length > 10) throw new HttpError(400, 'Up to 10 emergency contacts.');
    set.emergencyContacts = b.emergencyContacts.map((c) => ({ name: String(c?.name || '').trim().slice(0, 60), role: String(c?.role || '').trim().slice(0, 40), phone: String(c?.phone || '').trim() }))
      .filter((c) => c.name || c.phone);
    for (const c of set.emergencyContacts) if (!/^[+\d][\d\s-]{2,16}$/.test(c.phone)) throw new HttpError(400, `Enter a valid phone for ${c.name || 'the emergency contact'}.`);
  }
  let deviceKey = null;
  if (b.newDeviceKey) { deviceKey = crypto.randomBytes(18).toString('base64url'); set.deviceKeyHash = crypto.createHash('sha256').update(deviceKey).digest('hex'); set.deviceKeyHint = deviceKey.slice(-4); }
  set.updatedBy = req.user._id;
  await LogisticsSettings.updateOne({ schoolId: req.user.schoolId }, { $set: set }, { upsert: true });
  await audit(req, 'UPDATE', 'Settings', null, Object.keys(set).filter((k) => k !== 'updatedBy' && k !== 'deviceKeyHash').join(', '));
  res.json({ success: true, message: deviceKey ? 'Saved. Copy the device key now – it is shown only once.' : 'Logistics settings saved.', data: { ...(deviceKey ? { deviceKey } : {}) } });
});

// ================================================================================================ crew (driver / attendant app)
export const crewHome = asyncHandler(async (req, res) => {
  const route = await routeOfCrew(req.user);
  const [st, vehicle, trip, staff] = await Promise.all([
    logisticsSettings(req.user.schoolId),
    route?.vehicleId ? Vehicle.findById(route.vehicleId).select('regNo type capacity status color').lean() : null,
    route ? TransportTrip.findOne({ schoolId: req.user.schoolId, routeId: route._id, status: 'ACTIVE' }).select('_id direction startedAt phase').lean() : null,
    TransportStaff.find({ schoolId: req.user.schoolId, routeId: route?._id || null, status: 'ACTIVE' }).select('kind name phone').lean(),
  ]);
  res.json({ success: true, data: { role: req.user.role, route: route ? { _id: route._id, name: route.name, vehicleNo: route.vehicleNo, stops: route.stops || [] } : null,
    vehicle, activeTrip: trip, crew: staff, boarding: st.boarding, emergencyContacts: st.emergencyContacts, transportDeskPhone: st.transportDeskPhone } });
});

// ================================================================================================ boarding: QR / RFID / NFC
async function studentFromCode(schoolId, code, method) {
  if (method === 'QR') { const t = readToken(schoolId, code); return t?.kind === 'S' ? t.id : null; }
  const card = await TransportCard.findOne({ schoolId, uid: String(code || '').trim().toUpperCase(), status: 'ACTIVE' }).select('studentId').lean();
  return card ? String(card.studentId) : null;
}
/** Marks a scanned student as picked up (morning) / dropped (evening) on the trip; parents get the usual push. */
export async function boardStudent({ schoolId, branchId, trip, method, code, user, deviceId = '', lat = null, lng = null }) {
  const log = (result, extra = {}) => BoardingScan.create({ schoolId, branchId: trip?.branchId || branchId, tripId: trip?._id, routeId: trip?.routeId, method, result, at: new Date(), by: user?._id, deviceId, lat, lng, ...extra });
  const studentId = await studentFromCode(schoolId, code, method);
  if (!studentId) { await log('UNKNOWN_CARD'); return { ok: false, result: 'UNKNOWN_CARD', message: method === 'QR' ? 'This QR code is not a student ID card of this school.' : 'Card not registered. Add it in Logistics → Boarding cards.' }; }
  if (!trip) { await log('NO_TRIP', { studentId }); return { ok: false, result: 'NO_TRIP', message: 'No trip is running. Start the trip first.' }; }
  const row = await TripStudent.findOne({ tripId: trip._id, studentId }).lean();
  if (!row) {
    const s = await Student.findById(studentId).select('name').lean();
    await log('NOT_ON_ROUTE', { studentId, studentName: s?.name });
    return { ok: false, result: 'NOT_ON_ROUTE', message: `${s?.name || 'This student'} is not on this bus route.` };
  }
  const action = trip.direction === 'TO_SCHOOL' ? 'PICKED_UP' : 'DROPPED';
  if (['PICKED_UP', 'DROPPED'].includes(row.status)) { await log('ALREADY', { studentId, studentName: row.studentName, action }); return { ok: true, result: 'ALREADY', message: `${row.studentName} is already marked.`, studentName: row.studentName }; }
  const route = await TransportRoute.findById(trip.routeId).lean();
  await markStudent(trip, route, row, action, user || { _id: null });
  await log('OK', { studentId, studentName: row.studentName, action, vehicleId: route?.vehicleId });
  return { ok: true, result: 'OK', action, studentName: row.studentName, message: `${row.studentName} ${action === 'PICKED_UP' ? 'boarded' : 'dropped'} ✓` };
}
export const scanBoarding = asyncHandler(async (req, res) => {
  const { code, method = 'QR', tripId, lat, lng } = req.body || {};
  if (!['QR', 'RFID', 'NFC'].includes(method)) throw new HttpError(400, 'Method must be QR, RFID or NFC.');
  if (!code || String(code).length > 200) throw new HttpError(400, 'Scan a card or enter its number.');
  const st = await logisticsSettings(req.user.schoolId);
  if (!st.boarding[method.toLowerCase()]) throw new HttpError(400, `${method} boarding is switched off in Logistics → Settings.`);
  let trip = null;
  if (tripId) {
    if (!oidOk(tripId)) throw new HttpError(404, 'Trip not found.');
    trip = await TransportTrip.findOne({ _id: tripId, schoolId: req.user.schoolId, status: 'ACTIVE' });
    if (trip && ['DRIVER', 'ATTENDANT'].includes(req.user.role)) {
      const route = await routeOfCrew(req.user);
      if (!route || String(route._id) !== String(trip.routeId)) throw new HttpError(403, 'This is not your trip.');
    }
  } else {
    const route = await routeOfCrew(req.user);
    if (route) trip = await TransportTrip.findOne({ schoolId: req.user.schoolId, routeId: route._id, status: 'ACTIVE' });
  }
  const out = await boardStudent({ schoolId: req.user.schoolId, branchId: req.user.branchId, trip, method, code, user: req.user, lat: Number.isFinite(+lat) ? +lat : null, lng: Number.isFinite(+lng) ? +lng : null });
  res.status(out.ok ? 200 : 400).json({ success: out.ok, message: out.message, data: out });
});
export const boardingLog = asyncHandler(async (req, res) => {
  const f = { ...scope(req) };
  if (req.query.date) { const d = new Date(`${req.query.date}T00:00:00+05:30`); if (!isNaN(d)) f.at = { $gte: d, $lt: new Date(d.getTime() + 864e5) }; }
  if (req.query.routeId && oidOk(req.query.routeId)) f.routeId = req.query.routeId;
  const rows = await BoardingScan.find(f).sort({ at: -1 }).limit(Math.min(500, +req.query.limit || 200)).lean();
  const routes = await TransportRoute.find({ _id: { $in: [...new Set(rows.map((r) => String(r.routeId)).filter(oidOk))] } }).select('name vehicleNo').lean();
  const rn = new Map(routes.map((r) => [String(r._id), label(r)]));
  res.json({ success: true, data: { items: rows.map((r) => ({ ...r, route: rn.get(String(r.routeId)) || '' })) } });
});

// ================================================================================================ incidents / SOS / breakdown
async function parentsOfRoute(schoolId, routeId) {
  if (!routeId) return [];
  return (await routeRiders(schoolId, routeId)).flatMap((s) => s.users);
}
export const reportIncident = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const type = String(b.type || 'SOS').toUpperCase();
  if (!['SOS', 'BREAKDOWN', 'ACCIDENT', 'MEDICAL', 'DELAY', 'MISCONDUCT', 'OTHER'].includes(type)) throw new HttpError(400, 'Choose the type of emergency.');
  const description = String(b.description || '').trim().slice(0, 1000);
  if (!['SOS', 'BREAKDOWN', 'ACCIDENT', 'MEDICAL'].includes(type) && description.length < 5) throw new HttpError(400, 'Describe what happened.');
  let route = null, trip = null, studentId = null;
  if (['DRIVER', 'ATTENDANT'].includes(req.user.role)) route = await routeOfCrew(req.user);
  else if (['PARENT', 'STUDENT'].includes(req.user.role)) {
    const fam = await loadFamily(req);
    const kids = fam?.students || [];
    const kid = (b.studentId && kids.find((k) => String(k._id) === String(b.studentId))) || kids.find((k) => k.transportRouteId) || kids[0];
    if (!kid) throw new HttpError(400, 'No child linked to this login.');
    studentId = kid._id;
    const full = await Student.findById(kid._id).select('transportRouteId').lean();
    if (full?.transportRouteId) route = await TransportRoute.findOne({ _id: full.transportRouteId, schoolId: req.user.schoolId }).lean();
  } else if (b.routeId && oidOk(b.routeId)) route = await TransportRoute.findOne({ _id: b.routeId, ...scope(req) }).lean();
  if (route) trip = await TransportTrip.findOne({ schoolId: req.user.schoolId, routeId: route._id, status: 'ACTIVE' }).select('_id last branchId').lean();
  const lat = Number.isFinite(+b.lat) ? +b.lat : trip?.last?.lat ?? null, lng = Number.isFinite(+b.lng) ? +b.lng : trip?.last?.lng ?? null;
  const branchId = route?.branchId || req.user.branchId;
  if (!branchId) throw new HttpError(400, 'branchId is required.');
  const severity = ['SOS', 'ACCIDENT', 'MEDICAL'].includes(type) ? 'CRITICAL' : type === 'BREAKDOWN' ? 'HIGH' : 'MEDIUM';
  const inc = await TransportIncident.create({ schoolId: req.user.schoolId, branchId, type, severity, tripId: trip?._id, routeId: route?._id, vehicleId: route?.vehicleId, studentId,
    reportedBy: req.user._id, reporterRole: req.user.role, reporterName: req.user.name, lat, lng, description, createdBy: req.user._id,
    timeline: [{ by: req.user._id, byName: req.user.name, action: 'REPORTED', note: description }] });
  const where = lat != null ? ` Location: https://maps.google.com/?q=${lat},${lng}` : '';
  const icon = { SOS: '🆘', BREAKDOWN: '🔧', ACCIDENT: '🚨', MEDICAL: '🚑' }[type] || '⚠️';
  await notifyManagers(req.user.schoolId, branchId, `${icon} ${type === 'SOS' ? 'SOS' : type[0] + type.slice(1).toLowerCase()} – ${route ? label(route) : 'transport'}`,
    `${req.user.name} (${req.user.role.toLowerCase().replace('_', ' ')}): ${description || type}.${where}`, `inc:${inc._id}`, 'LOGISTICS_ALERT');
  if (type === 'BREAKDOWN' && route?.vehicleId) await Vehicle.updateOne({ _id: route.vehicleId, schoolId: req.user.schoolId }, { $set: { status: 'BREAKDOWN' } });
  const st = await logisticsSettings(req.user.schoolId);
  if (route && st.autoNotifyParentsOnBreakdown && ['BREAKDOWN', 'ACCIDENT'].includes(type) && !['PARENT', 'STUDENT'].includes(req.user.role)) {
    await notify({ schoolId: req.user.schoolId, branchId, userIds: await parentsOfRoute(req.user.schoolId, route._id), title: `Bus ${type === 'BREAKDOWN' ? 'breakdown' : 'incident'}: ${label(route)}`,
      body: type === 'BREAKDOWN' ? 'The bus has a breakdown. The school is arranging another vehicle. Your child is safe with the bus staff; we will update you.'
        : 'There was an incident with the bus. The school transport team is on it and will call you if your child needs you.', key: `incp:${inc._id}`, source: 'LOGISTICS_PARENT' });
    await TransportIncident.updateOne({ _id: inc._id }, { $set: { parentsNotified: true }, $push: { timeline: { by: null, byName: 'System', action: 'PARENTS_NOTIFIED' } } });
  }
  await audit(req, 'REPORT', 'Incident', inc._id, `${type} ${description}`);
  res.status(201).json({ success: true, message: type === 'SOS' ? 'SOS sent. The school transport team has been alerted.' : 'Reported to the school transport team.', data: { item: inc } });
});
export const listIncidents = asyncHandler(async (req, res) => {
  const f = { ...scope(req) };
  if (['DRIVER', 'ATTENDANT', 'PARENT', 'STUDENT'].includes(req.user.role)) f.reportedBy = req.user._id;
  if (req.query.status) f.status = req.query.status;
  const items = await TransportIncident.find(f).sort({ createdAt: -1 }).limit(200).lean();
  const routes = await TransportRoute.find({ _id: { $in: items.map((i) => i.routeId).filter(Boolean) } }).select('name vehicleNo').lean();
  const vehicles = await Vehicle.find({ _id: { $in: items.flatMap((i) => [i.vehicleId, i.replacementVehicleId]).filter(Boolean) } }).select('regNo').lean();
  const rn = new Map(routes.map((r) => [String(r._id), label(r)])), vn = new Map(vehicles.map((v) => [String(v._id), v.regNo]));
  res.json({ success: true, data: { items: items.map((i) => ({ ...i, route: rn.get(String(i.routeId)) || '', vehicle: vn.get(String(i.vehicleId)) || '', replacementVehicle: vn.get(String(i.replacementVehicleId)) || '' })) } });
});
export const updateIncident = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.id)) throw new HttpError(404, 'Incident not found.');
  const inc = await TransportIncident.findOne({ _id: req.params.id, ...scope(req) });
  if (!inc) throw new HttpError(404, 'Incident not found.');
  const action = String(req.body?.action || ''), note = String(req.body?.note || '').trim().slice(0, 500);
  const route = inc.routeId ? await TransportRoute.findById(inc.routeId) : null;
  const push = (a, n = note) => inc.timeline.push({ by: req.user._id, byName: req.user.name, action: a, note: n });
  if (action === 'ACKNOWLEDGE') { if (inc.status === 'OPEN') inc.status = 'ACKNOWLEDGED'; push('ACKNOWLEDGED'); }
  else if (action === 'RESOLVE') {
    inc.status = 'RESOLVED'; inc.resolvedAt = new Date(); push('RESOLVED');
    if (inc.type === 'BREAKDOWN' && inc.vehicleId && req.body?.vehicleBackInService) await Vehicle.updateOne({ _id: inc.vehicleId, schoolId: inc.schoolId }, { $set: { status: 'AVAILABLE' } });
  } else if (action === 'NOTE') { if (!note) throw new HttpError(400, 'Write the note.'); push('NOTE'); }
  else if (action === 'NOTIFY_PARENTS') {
    if (!route) throw new HttpError(400, 'This incident has no route, so there are no parents to tell.');
    const msg = note || 'Update from the school transport team about your child\'s bus.';
    const sent = await notify({ schoolId: inc.schoolId, branchId: inc.branchId, userIds: await parentsOfRoute(inc.schoolId, route._id), title: `Bus update: ${label(route)}`, body: msg, key: `incn:${inc._id}:${inc.timeline.length}`, source: 'LOGISTICS_PARENT' });
    inc.parentsNotified = inc.parentsNotified || sent; push('PARENTS_NOTIFIED', msg);
  } else if (action === 'REPLACE_VEHICLE') {
    if (!route) throw new HttpError(400, 'This incident has no route.');
    const v = oidOk(req.body?.vehicleId) ? await Vehicle.findOne({ _id: req.body.vehicleId, schoolId: inc.schoolId }).lean() : null;
    if (!v) throw new HttpError(400, 'Choose the replacement vehicle.');
    if (['MAINTENANCE', 'BREAKDOWN', 'INACTIVE'].includes(v.status)) throw new HttpError(400, `${v.regNo} is not available (${v.status.toLowerCase()}).`);
    const oldId = route.vehicleId;
    route.vehicleId = v._id; route.vehicleNo = v.regNo; await route.save();
    if (oldId && String(oldId) !== String(v._id)) await Vehicle.updateOne({ _id: oldId, schoolId: inc.schoolId, status: { $ne: 'INACTIVE' } }, { $set: { status: inc.type === 'BREAKDOWN' ? 'BREAKDOWN' : 'MAINTENANCE' } });
    inc.replacementVehicleId = v._id; push('VEHICLE_REPLACED', `${v.regNo}${note ? ' – ' + note : ''}`);
    await notify({ schoolId: inc.schoolId, branchId: inc.branchId, userIds: await parentsOfRoute(inc.schoolId, route._id), title: `Replacement bus: ${route.name}`,
      body: `Your child's bus is now ${v.regNo}${v.color ? ' (' + v.color + ')' : ''}. ${note}`.trim(), key: `incr:${inc._id}:${v._id}`, source: 'LOGISTICS_PARENT' });
    inc.parentsNotified = true;
  } else throw new HttpError(400, 'Unknown action.');
  await inc.save();
  await audit(req, action, 'Incident', inc._id, note);
  res.json({ success: true, message: 'Updated.', data: { item: inc } });
});

// ================================================================================================ parent: my transport + requests
export const myTransport = asyncHandler(async (req, res) => {
  const fam = await loadFamily(req);
  const kids = await Student.find({ _id: { $in: (fam?.students || []).map((k) => k._id) }, schoolId: req.user.schoolId })
    .select('name classId transportRouteId transportStop transportDropStop transportStatus transportFeeAmount').lean();
  const routes = await TransportRoute.find({ _id: { $in: kids.map((k) => k.transportRouteId).filter(Boolean) }, schoolId: req.user.schoolId }).lean();
  const vehicles = await Vehicle.find({ _id: { $in: routes.map((r) => r.vehicleId).filter(Boolean) } }).select('regNo type color capacity').lean();
  const crewUsers = routes.flatMap((r) => [r.driverUserId, r.attendantUserId]).filter(Boolean);
  const crew = await TransportStaff.find({ schoolId: req.user.schoolId, status: 'ACTIVE', $or: [{ routeId: { $in: routes.map((r) => r._id) } }, { userId: { $in: crewUsers } }] }).select('kind name phone routeId userId').lean();
  const [st, requests, trips] = await Promise.all([
    logisticsSettings(req.user.schoolId),
    TransportRequest.find({ schoolId: req.user.schoolId, studentId: { $in: kids.map((k) => k._id) } }).sort({ createdAt: -1 }).limit(20).lean(),
    TransportTrip.find({ schoolId: req.user.schoolId, routeId: { $in: routes.map((r) => r._id) }, status: 'ACTIVE' }).select('routeId direction startedAt last').lean(),
  ]);
  const crewOf = (r, kind) => crew.find((c) => c.kind === kind && (String(c.routeId) === String(r._id) || String(c.userId) === String(kind === 'DRIVER' ? r.driverUserId : r.attendantUserId)));
  const children = kids.map((k) => {
    const r = routes.find((x) => String(x._id) === String(k.transportRouteId));
    if (!r) return { studentId: k._id, name: k.name, usesTransport: false };
    const v = vehicles.find((x) => String(x._id) === String(r.vehicleId));
    const d = crewOf(r, 'DRIVER'), a = crewOf(r, 'ATTENDANT');
    const stopInfo = (name) => { const p = (r.stopPoints || []).find((x) => String(x.name).toLowerCase() === String(name || '').toLowerCase()); return { name: name || '', pickupTime: p?.pickupTime || '', dropTime: p?.dropTime || '' }; };
    const trip = trips.find((t) => String(t.routeId) === String(r._id));
    return { studentId: k._id, name: k.name, usesTransport: k.transportStatus !== 'SUSPENDED', status: k.transportStatus || 'ACTIVE',
      route: { _id: r._id, name: r.name, routeNumber: r.routeNumber || '', stops: r.stops || [], morningStart: r.morningStart || '', eveningStart: r.eveningStart || '' },
      vehicle: v ? { regNo: v.regNo, type: v.type, color: v.color || '' } : (r.vehicleNo ? { regNo: r.vehicleNo } : null),
      driver: d ? { name: d.name, phone: d.phone } : (r.driverName ? { name: r.driverName, phone: r.driverPhone || '' } : null),
      attendant: a ? { name: a.name, phone: a.phone } : null,
      pickup: stopInfo(k.transportStop), drop: stopInfo(k.transportDropStop || k.transportStop),
      liveTrip: trip ? { direction: trip.direction, startedAt: trip.startedAt, last: trip.last || null } : null };
  });
  res.json({ success: true, data: { children, requests, emergencyContacts: st.emergencyContacts, transportDeskPhone: st.transportDeskPhone } });
});

const REQ_TYPES = ['NEW', 'CHANGE_STOP', 'CHANGE_ROUTE', 'STOP_SERVICE', 'TEMPORARY'];
export const createRequest = asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!REQ_TYPES.includes(b.type)) throw new HttpError(400, 'Choose the type of request.');
  let student;
  if (['PARENT', 'STUDENT'].includes(req.user.role)) {
    const fam = await loadFamily(req);
    const kid = (fam?.students || []).find((k) => String(k._id) === String(b.studentId));
    if (!kid) throw new HttpError(403, 'Choose your child.');
    student = await Student.findById(kid._id).select('name branchId transportRouteId transportStop').lean();
  } else {
    if (!oidOk(b.studentId)) throw new HttpError(400, 'Choose the student.');
    student = await Student.findOne({ _id: b.studentId, ...scope(req) }).select('name branchId transportRouteId transportStop').lean();
    if (!student) throw new HttpError(404, 'Student not found.');
  }
  let route = null;
  if (['NEW', 'CHANGE_ROUTE', 'CHANGE_STOP', 'TEMPORARY'].includes(b.type)) {
    const routeId = b.routeId || student.transportRouteId;
    route = oidOk(routeId) ? await TransportRoute.findOne({ _id: routeId, schoolId: req.user.schoolId, status: { $ne: 'INACTIVE' } }).lean() : null;
    if (!route) throw new HttpError(400, 'Choose the bus route.');
    const stops = (route.stops || []).map((s) => String(s).toLowerCase());
    if (!b.pickupStop || !stops.includes(String(b.pickupStop).toLowerCase())) throw new HttpError(400, 'Choose a pickup stop of this route.');
    if (b.dropStop && !stops.includes(String(b.dropStop).toLowerCase())) throw new HttpError(400, 'Choose a drop stop of this route.');
  }
  if (b.type === 'TEMPORARY' && (!b.fromDate || !b.toDate || new Date(b.toDate) < new Date(b.fromDate))) throw new HttpError(400, 'Choose valid from and to dates.');
  if (await TransportRequest.exists({ schoolId: req.user.schoolId, studentId: student._id, status: 'PENDING', type: b.type })) throw new HttpError(409, 'A request of this type is already waiting for the school.');
  const item = await TransportRequest.create({ schoolId: req.user.schoolId, branchId: student.branchId, createdBy: req.user._id, studentId: student._id, requestedBy: req.user._id, requesterName: req.user.name,
    type: b.type, routeId: route?._id, pickupStop: b.pickupStop || '', dropStop: b.dropStop || '', fromDate: b.fromDate || null, toDate: b.toDate || null, reason: String(b.reason || '').trim().slice(0, 500) });
  await notifyManagers(req.user.schoolId, student.branchId, `🚌 Transport request: ${student.name}`, `${req.user.name}: ${b.type.replace('_', ' ').toLowerCase()}${route ? ' · ' + route.name : ''}${b.pickupStop ? ' · ' + b.pickupStop : ''}`, `req:${item._id}`);
  await audit(req, 'CREATE', 'TransportRequest', item._id, `${student.name} ${b.type}`);
  res.status(201).json({ success: true, message: 'Request sent to the school.', data: { item } });
});
export const listRequests = asyncHandler(async (req, res) => {
  const f = { schoolId: req.user.schoolId };
  if (['PARENT', 'STUDENT'].includes(req.user.role)) f.studentId = { $in: ((await loadFamily(req))?.students || []).map((k) => k._id) };
  else Object.assign(f, scope(req));
  if (req.query.status) f.status = req.query.status;
  const items = await TransportRequest.find(f).sort({ createdAt: -1 }).limit(300).lean();
  const [students, routes] = await Promise.all([Student.find({ _id: { $in: items.map((i) => i.studentId) } }).select('name admissionNo transportStop').lean(),
    TransportRoute.find({ _id: { $in: items.map((i) => i.routeId).filter(Boolean) } }).select('name').lean()]);
  res.json({ success: true, data: { items: items.map((i) => ({ ...i, studentName: students.find((s) => String(s._id) === String(i.studentId))?.name || '', admissionNo: students.find((s) => String(s._id) === String(i.studentId))?.admissionNo || '', routeName: routes.find((r) => String(r._id) === String(i.routeId))?.name || '' })) } });
});
export const decideRequest = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.id)) throw new HttpError(404, 'Request not found.');
  const item = await TransportRequest.findOne({ _id: req.params.id, ...scope(req) });
  if (!item) throw new HttpError(404, 'Request not found.');
  if (item.status !== 'PENDING') throw new HttpError(409, 'This request was already decided.');
  const decision = req.body?.decision;
  if (!['APPROVED', 'REJECTED'].includes(decision)) throw new HttpError(400, 'Approve or reject.');
  const note = String(req.body?.note || '').trim().slice(0, 300);
  if (decision === 'REJECTED' && !note) throw new HttpError(400, 'Write the reason for rejecting.');
  const student = await Student.findOne({ _id: item.studentId, schoolId: req.user.schoolId });
  if (!student) throw new HttpError(404, 'Student not found.');
  if (decision === 'APPROVED' && item.type !== 'TEMPORARY') {
    const before = student.toObject();
    if (item.type === 'STOP_SERVICE') student.transportStatus = 'SUSPENDED';
    else { student.transportRouteId = item.routeId; student.transportStop = item.pickupStop; student.transportDropStop = item.dropStop || ''; student.transportStatus = 'ACTIVE'; student.transportRequired = true; }
    await student.save({ validateModifiedOnly: true });
    await recordAssignment(req, student.toObject(), before);
  }
  Object.assign(item, { status: decision, decidedBy: req.user._id, decidedAt: new Date(), decisionNote: note });
  await item.save();
  const parents = await Parent.find({ schoolId: req.user.schoolId, _id: { $in: student.parentIds || [] } }).select('userId').lean();
  await notify({ schoolId: req.user.schoolId, branchId: student.branchId, userIds: [...parents.map((p) => p.userId), item.requestedBy], title: `Transport request ${decision === 'APPROVED' ? 'approved ✅' : 'not approved'}`,
    body: `${student.name}: ${item.type.replace('_', ' ').toLowerCase()}${note ? ' – ' + note : ''}`, key: `reqd:${item._id}`, source: 'LOGISTICS_PARENT' });
  await audit(req, decision, 'TransportRequest', item._id, `${student.name} ${item.type} ${note}`);
  res.json({ success: true, message: decision === 'APPROVED' ? 'Approved. The student\'s transport is updated.' : 'Rejected.', data: { item } });
});

// ================================================================================================ student allocation (transport manager)
export const allocations = asyncHandler(async (req, res) => {
  const f = { ...scope(req), status: 'ACTIVE' };
  if (req.query.routeId === 'none') f.transportRouteId = null; else if (oidOk(req.query.routeId)) f.transportRouteId = req.query.routeId; else f.transportRouteId = { $ne: null };
  if (req.query.q) { const rx = String(req.query.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); f.$or = [{ name: { $regex: rx, $options: 'i' } }, { admissionNo: { $regex: rx, $options: 'i' } }]; }
  const items = await Student.find(f).select('name admissionNo classId transportRouteId transportStop transportDropStop transportStatus transportFeeApplicable transportFeeAmount').sort({ name: 1 }).limit(Math.min(500, +req.query.limit || 300)).lean();
  res.json({ success: true, data: { items } });
});
export const allocate = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.studentId)) throw new HttpError(404, 'Student not found.');
  const student = await Student.findOne({ _id: req.params.studentId, ...scope(req) });
  if (!student) throw new HttpError(404, 'Student not found.');
  const b = req.body || {}, before = student.toObject();
  if (b.transportRouteId === null || b.transportRouteId === '') { student.transportRouteId = null; student.transportStop = ''; student.transportDropStop = ''; }
  else {
    const route = oidOk(b.transportRouteId) ? await TransportRoute.findOne({ _id: b.transportRouteId, schoolId: req.user.schoolId }).lean() : null;
    if (!route) throw new HttpError(400, 'Choose the bus route.');
    const stops = (route.stops || []).map((s) => String(s).toLowerCase());
    if (!b.transportStop || !stops.includes(String(b.transportStop).toLowerCase())) throw new HttpError(400, 'Choose a pickup stop of this route.');
    if (b.transportDropStop && !stops.includes(String(b.transportDropStop).toLowerCase())) throw new HttpError(400, 'Choose a drop stop of this route.');
    const riders = await Student.countDocuments({ schoolId: req.user.schoolId, transportRouteId: route._id, status: 'ACTIVE', transportStatus: { $ne: 'SUSPENDED' }, _id: { $ne: student._id } });
    const v = route.vehicleId ? await Vehicle.findById(route.vehicleId).select('capacity regNo').lean() : null;
    if (v && riders >= v.capacity && !b.allowOverCapacity) throw new HttpError(409, `${v.regNo} is full (${riders}/${v.capacity} seats). Choose another route or tick "allow over capacity".`);
    Object.assign(student, { transportRouteId: route._id, transportStop: b.transportStop, transportDropStop: b.transportDropStop || '', transportRequired: true });
  }
  if (b.transportStatus !== undefined) { if (!['ACTIVE', 'SUSPENDED'].includes(b.transportStatus)) throw new HttpError(400, 'Status must be ACTIVE or SUSPENDED.'); student.transportStatus = b.transportStatus; }
  if (b.transportFeeApplicable !== undefined) student.transportFeeApplicable = !!b.transportFeeApplicable;
  if (b.transportFeeAmount !== undefined) { const n = b.transportFeeAmount === '' || b.transportFeeAmount === null ? null : Number(b.transportFeeAmount); if (n !== null && (!Number.isFinite(n) || n < 0)) throw new HttpError(400, 'Enter a valid fee.'); student.transportFeeAmount = n; }
  await student.save({ validateModifiedOnly: true });
  await recordAssignment(req, student.toObject(), before);
  await audit(req, 'ALLOCATE', 'Student', student._id, `${student.name} → ${student.transportStop || 'no bus'}`);
  res.json({ success: true, message: 'Transport allocation saved.', data: { item: student } });
});
export const studentHistory = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.studentId)) throw new HttpError(404, 'Student not found.');
  const s = await Student.findOne({ _id: req.params.studentId, ...scope(req) }).select('name').lean();
  if (!s) throw new HttpError(404, 'Student not found.');
  const [assign, rides, scans] = await Promise.all([
    TransportAssignment.find({ schoolId: req.user.schoolId, studentId: s._id }).sort({ at: -1 }).limit(50).lean(),
    TripStudent.find({ schoolId: req.user.schoolId, studentId: s._id }).sort({ createdAt: -1 }).limit(60).select('direction status stopName pickedAt createdAt routeId').lean(),
    BoardingScan.find({ schoolId: req.user.schoolId, studentId: s._id }).sort({ at: -1 }).limit(60).lean(),
  ]);
  res.json({ success: true, data: { student: s, assignments: assign, rides, scans } });
});

// ================================================================================================ crew duty (attendance)
export const dutyList = asyncHandler(async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : day();
  const [staff, marks] = await Promise.all([TransportStaff.find({ ...scope(req), status: 'ACTIVE' }).select('kind name phone routeId shift').sort({ kind: 1, name: 1 }).lean(), StaffDuty.find({ ...scope(req), date }).lean()]);
  res.json({ success: true, data: { date, items: staff.map((s) => { const m = marks.find((x) => String(x.staffId) === String(s._id)); return { ...s, status: m?.status || '', inTime: m?.inTime || '', outTime: m?.outTime || '', note: m?.note || '' }; }) } });
});
export const saveDuty = asyncHandler(async (req, res) => {
  const { date, entries } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || date > day()) throw new HttpError(400, 'Choose a date (not in the future).');
  if (!Array.isArray(entries) || !entries.length || entries.length > 300) throw new HttpError(400, 'Mark at least one person.');
  const staff = await TransportStaff.find({ ...scope(req), _id: { $in: entries.map((e) => e.staffId).filter(oidOk) } }).select('_id branchId name').lean();
  let saved = 0;
  for (const e of entries) {
    const s = staff.find((x) => String(x._id) === String(e.staffId));
    if (!s || !['PRESENT', 'ABSENT', 'LEAVE', 'HALF_DAY'].includes(e.status)) continue;
    for (const k of ['inTime', 'outTime']) if (e[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(e[k])) throw new HttpError(400, `${s.name}: time must look like 06:45.`);
    await StaffDuty.updateOne({ schoolId: req.user.schoolId, staffId: s._id, date }, { $set: { branchId: s.branchId, status: e.status, inTime: e.inTime || '', outTime: e.outTime || '', note: String(e.note || '').slice(0, 200), markedBy: req.user._id } }, { upsert: true });
    saved++;
  }
  await audit(req, 'MARK', 'StaffDuty', null, `${date}: ${saved} marked`);
  res.json({ success: true, message: `Attendance saved for ${saved}.` });
});

// ================================================================================================ alerts, availability, audit
export const listAlerts = asyncHandler(async (req, res) => {
  const f = { ...scope(req) };
  if (req.query.open === '1') f.acknowledged = false;
  if (req.query.type) f.type = req.query.type;
  res.json({ success: true, data: { items: await LogisticsAlert.find(f).sort({ at: -1 }).limit(300).lean() } });
});
export const ackAlert = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.id)) throw new HttpError(404, 'Alert not found.');
  const r = await LogisticsAlert.updateOne({ _id: req.params.id, ...scope(req) }, { $set: { acknowledged: true, ackBy: req.user._id, ackAt: new Date() } });
  if (!r.matchedCount) throw new HttpError(404, 'Alert not found.');
  res.json({ success: true, message: 'Alert acknowledged.' });
});
export const availability = asyncHandler(async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : day();
  const from = new Date(`${date}T00:00:00+05:30`), to = new Date(from.getTime() + 864e5);
  const [vehicles, routes, trips] = await Promise.all([Vehicle.find(scope(req)).select('regNo type capacity status').lean(), TransportRoute.find({ ...scope(req), status: { $ne: 'INACTIVE' } }).select('name vehicleId').lean(),
    SpecialTrip.find({ ...scope(req), date: { $gte: from, $lt: to }, status: { $ne: 'CANCELLED' } }).select('title vehicleId startTime returnTime').lean()]);
  res.json({ success: true, data: { date, items: vehicles.map((v) => {
    const r = routes.filter((x) => String(x.vehicleId) === String(v._id)), t = trips.filter((x) => String(x.vehicleId) === String(v._id));
    return { ...v, routes: r.map((x) => x.name), specialTrips: t.map((x) => `${x.title}${x.startTime ? ' ' + x.startTime : ''}`), free: !['MAINTENANCE', 'BREAKDOWN', 'INACTIVE'].includes(v.status) && !t.length };
  }) } });
});
export const auditLog = asyncHandler(async (req, res) => {
  const items = await LogisticsAudit.find({ schoolId: req.user.schoolId }).sort({ at: -1 }).limit(Math.min(500, +req.query.limit || 200)).lean();
  res.json({ success: true, data: { items } });
});
export { managerIds, isManager };
