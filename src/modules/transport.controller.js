// School bus live tracking.
//   Driver (role DRIVER, mobile app): his route and students, trip with the route's start workflow, live GPS, pickup / drop marks.
//     Start workflows (Transport → route): FROM_SCHOOL (A, starts at school), FROM_CURRENT (B, from home / parking),
//     COLLECT_AT_SCHOOL (C, driver first travels to school, collects the vehicle, then starts the pickup route — no parent alerts before that).
//   Parent / student: confirm the home location; where the child's bus is, ETA to the child's stop, status, OK on the arrival alert.
//   School admin / staff: monitoring dashboard (all buses, students, acknowledgements), student locations, settings, history.
import mongoose from 'mongoose';
import { ClassRoom, Parent, Student } from '../models/academic.models.js';
import { StudentLocation, TransportAssignment, TransportEvent, TransportRoute, TransportTrip, TripStudent } from '../models/ops.models.js';
import School from '../models/School.js';
import User from '../models/User.js';
import { loadFamily } from '../utils/family.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import { dueStatus, punctuality, recordTripStart, timeText as tText } from './transport.jobs.js';
import {
  DEFAULT_SETTINGS, acknowledge, logEvent, markArrived, markStudent, notifyUsers, routeRiders, same, sendArrival, sendReminders, settingsOf, timeText,
} from './transport.alerts.js';
import {
  SCHOOL_RADIUS_M, advance, cleanPoints, distanceM, etaTo, etaToPoint, sequenceOf, smoothSpeed, validPoint,
} from '../utils/busEta.js';
import { checkTripSafety } from './logistics.common.js';

const PATH_MAX = 3000, PATH_STEP_M = 15, STALE_SEC = 120;
const DIR_TEXT = { TO_SCHOOL: 'morning pickup trip', FROM_SCHOOL: 'evening drop trip' };
const oidOk = (id) => mongoose.isValidObjectId(id);
const routeLabel = (route) => `${route.name}${route.vehicleNo ? ' · ' + route.vehicleNo : ''}`;
const stopFor = (student, direction) => (direction === 'FROM_SCHOOL' ? student.transportDropStop || student.transportStop : student.transportStop) || '';

/** Google Maps key for the map screens (kept in Hostinger env GOOGLE_MAPS_KEY, never in GitHub). */
export const mapConfig = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('location name address city state').lean();
  const schoolAddress = [school?.address, school?.city, school?.state].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  res.json({ success: true, data: { googleMapsKey: process.env.GOOGLE_MAPS_KEY || '', schoolLocation: validPoint(school?.location) ? school.location : null,
    schoolName: school?.name || '', schoolAddress, schoolCity: [school?.city, school?.state].filter(Boolean).join(', ') } });
});

// ---------------------------------------------------------------- settings
export const getSettings = asyncHandler(async (req, res) => res.json({ success: true, data: { settings: await settingsOf(req.user.schoolId), defaults: DEFAULT_SETTINGS } }));
export const saveSettings = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const num = (k, min, max) => { if (b[k] === undefined || b[k] === '') return undefined; const v = Number(b[k]); if (!Number.isFinite(v) || v < min || v > max) throw new HttpError(400, `${k} must be between ${min} and ${max}.`); return v; };
  const next = await settingsOf(req.user.schoolId);
  for (const [k, min, max] of [['alertMinutes', 2, 60], ['repeatMinutes', 1, 15], ['maxReminders', 0, 30], ['gpsIntervalSec', 3, 60]]) { const v = num(k, min, max); if (v !== undefined) next[k] = v; }
  for (const k of ['notifyPickup', 'collectLocation']) if (typeof b[k] === 'boolean') next[k] = b[k];
  await School.updateOne({ _id: req.user.schoolId }, { $set: { transportSettings: next } });
  res.json({ success: true, message: 'Transport settings saved.', data: { settings: await settingsOf(req.user.schoolId) } });
});

// ---------------------------------------------------------------- driver
async function driverRoute(req, routeId) {
  if (!oidOk(routeId)) throw new HttpError(404, 'Route not found.');
  const route = await TransportRoute.findOne({ _id: routeId, schoolId: req.user.schoolId }).lean();
  if (!route) throw new HttpError(404, 'Route not found.');
  if (req.user.role === 'DRIVER' && String(route.driverUserId) !== String(req.user._id)) throw new HttpError(403, 'This route is not assigned to you.');
  return route;
}

/** Driver home: route(s), vehicle, assigned students with pickup / drop points, any running trip, settings. */
export const driverHome = asyncHandler(async (req, res) => {
  const routes = await TransportRoute.find({ schoolId: req.user.schoolId, driverUserId: req.user._id, status: { $ne: 'INACTIVE' } })
    .select('name routeNumber vehicleNo stops stopPoints morningStart eveningStart runDays startWorkflow startPoint endPoint distanceKm durationMin').sort({ name: 1 }).lean();
  const [trips, school, settings] = await Promise.all([
    TransportTrip.find({ schoolId: req.user.schoolId, driverUserId: req.user._id, status: 'ACTIVE' }).select('-path').lean(),
    School.findById(req.user.schoolId).select('name location').lean(),
    settingsOf(req.user.schoolId),
  ]);
  const out = [];
  for (const r of routes) {
    const riders = await routeRiders(req.user.schoolId, r._id);
    out.push({ ...r, startWorkflow: r.startWorkflow || 'FROM_SCHOOL', activeTrip: trips.find((t) => String(t.routeId) === String(r._id)) || null, due: dueStatus(r),
      students: riders.map((s) => ({ _id: s._id, name: s.name, pickupStop: s.transportStop || '', dropStop: s.transportDropStop || s.transportStop || '' })) });
  }
  res.json({ success: true, data: { routes: out, schoolName: school?.name || '', schoolLocation: validPoint(school?.location) ? school.location : null, gpsIntervalSec: settings.gpsIntervalSec } });
});

/** The route part of a trip begins (pickup or drop): parents are told the bus started. */
async function beginRoute(trip, route, user) {
  trip.phase = 'ROUTE'; trip.routeStartedAt = new Date();
  trip.nextStopIndex = 0; trip.passedStops = []; trip.alertedStops = []; trip.leftSchool = false;
  if (trip.workflow === 'COLLECT_AT_SCHOOL' && trip.direction === 'TO_SCHOOL') await logEvent(trip, 'VEHICLE_DEPARTED', { userId: user?._id });
  await logEvent(trip, trip.direction === 'TO_SCHOOL' ? 'PICKUP_ROUTE_STARTED' : 'DROP_ROUTE_STARTED', { userId: user?._id });
  const riders = await routeRiders(trip.schoolId, trip.routeId);
  await notifyUsers(trip, riders.flatMap((s) => s.users), `Bus started – ${route.name}`,
    `${routeLabel(route)} started the ${DIR_TEXT[trip.direction]} at ${timeText(trip.routeStartedAt)}. Open Track bus to see it live.`, 'start');
}

export const startTrip = asyncHandler(async (req, res) => {
  const { routeId, direction, startedAt } = req.body || {};
  if (!['TO_SCHOOL', 'FROM_SCHOOL'].includes(direction)) throw new HttpError(400, 'Choose morning (pickup) or evening (drop).');
  const route = await driverRoute(req, routeId);
  if (route.status === 'INACTIVE') throw new HttpError(400, 'This route is switched off. Ask the school office.');
  const running = await TransportTrip.findOne({ schoolId: req.user.schoolId, routeId: route._id, status: 'ACTIVE' }).select('-path').lean();
  const settings = await settingsOf(req.user.schoolId);
  if (running) {
    if (String(running.driverUserId) === String(req.user._id) && running.direction === direction) return res.json({ success: true, message: 'Trip already running.', data: { trip: running, gpsIntervalSec: settings.gpsIntervalSec } });
    throw new HttpError(409, 'A trip is already running on this route. End it first.');
  }
  // started while the phone was offline: keep the real start time (up to 3 hours back)
  let at = new Date(startedAt || Date.now());
  if (Number.isNaN(at.getTime()) || at > new Date(Date.now() + 60000) || at < new Date(Date.now() - 3 * 3600e3)) at = new Date();
  const workflow = route.startWorkflow || 'FROM_SCHOOL';
  const trip = await TransportTrip.create({ schoolId: req.user.schoolId, branchId: route.branchId, routeId: route._id, driverUserId: req.user._id, direction, startedAt: at, createdBy: req.user._id,
    workflow, phase: direction === 'TO_SCHOOL' && workflow === 'COLLECT_AT_SCHOOL' ? 'TO_SCHOOL_FOR_VEHICLE' : 'ROUTE' });
  const sched = await recordTripStart(route, trip);
  if (sched) { trip.scheduledAt = sched.scheduledAt; trip.lateMin = sched.lateMin; await trip.save(); }
  await logEvent(trip, 'TRIP_STARTED', { userId: req.user._id, at, note: `${DIR_TEXT[direction]} · ${{ FROM_SCHOOL: 'starts at school', FROM_CURRENT: 'starts from current location', COLLECT_AT_SCHOOL: 'driver collects the vehicle at school first' }[workflow]}` });
  // the students of this trip (pickup point in the morning, drop point in the evening)
  const riders = await routeRiders(req.user.schoolId, route._id);
  if (riders.length) await TripStudent.insertMany(riders.map((s) => ({ schoolId: trip.schoolId, branchId: s.branchId || trip.branchId, tripId: trip._id, routeId: route._id, studentId: s._id,
    studentName: s.name, stopName: stopFor(s, direction), direction, parentUserIds: s.users, status: 'WAITING', ackStatus: 'NONE', reminders: 0 })), { ordered: false }).catch(() => {});
  if (trip.phase === 'ROUTE') { await beginRoute(trip, route, req.user); await trip.save(); }
  res.status(201).json({ success: true, message: trip.phase === 'ROUTE' ? 'Trip started. Keep the app running; location is shared until you end the trip.' : 'Trip started. Drive to school to collect the vehicle; parents are told when the pickup route starts.',
    data: { trip: trip.toObject(), gpsIntervalSec: settings.gpsIntervalSec } });
});

async function ownTrip(req, id) {
  if (!oidOk(id)) throw new HttpError(404, 'Trip not found.');
  const trip = await TransportTrip.findOne({ _id: id, schoolId: req.user.schoolId });
  if (!trip) throw new HttpError(404, 'Trip not found.');
  if (req.user.role === 'DRIVER' && String(trip.driverUserId) !== String(req.user._id)) throw new HttpError(403, 'This is not your trip.');
  // bus attendant (Transport Logistics): only the trips of the route he is assigned to
  if (req.user.role === 'ATTENDANT' && !(await TransportRoute.exists({ _id: trip.routeId, schoolId: req.user.schoolId, attendantUserId: req.user._id }))) throw new HttpError(403, 'This is not your trip.');
  return trip;
}

async function completeTrip(trip, route, reason, user, at = new Date()) {
  if (trip.status !== 'ACTIVE') return;
  trip.status = 'ENDED'; trip.phase = 'COMPLETED'; trip.endedAt = new Date(); trip.endReason = reason;
  // students never picked up on a morning trip are "missed"; alerts nobody answered have expired
  if (trip.direction === 'TO_SCHOOL') await TripStudent.updateMany({ tripId: trip._id, status: { $in: ['WAITING', 'NOTIFIED', 'ACKNOWLEDGED', 'ARRIVED'] } }, { $set: { status: 'MISSED', missedAt: at } });
  await TripStudent.updateMany({ tripId: trip._id, ackStatus: 'PENDING' }, { $set: { ackStatus: 'EXPIRED' } });
  if (trip.direction === 'FROM_SCHOOL') await logEvent(trip, 'DROP_COMPLETED', { userId: user?._id, at });
  await logEvent(trip, 'TRIP_COMPLETED', { userId: user?._id, at, note: reason });
}

async function finishAtSchool(trip, route, at, user) {
  trip.reachedSchoolAt = at;
  await logEvent(trip, 'REACHED_SCHOOL', { at, userId: user?._id });
  const riders = await routeRiders(trip.schoolId, trip.routeId);
  const onBoard = new Set((await TripStudent.find({ tripId: trip._id, status: 'PICKED_UP' }).select('studentId').lean()).map((r) => String(r.studentId)));
  // "reached school" goes to the families whose child is on the bus (or to everyone when the driver did not mark pickups)
  const users = (onBoard.size ? riders.filter((s) => onBoard.has(String(s._id))) : riders).flatMap((s) => s.users);
  await notifyUsers(trip, users, `Bus reached school – ${route.name}`, `${route.vehicleNo ? route.vehicleNo + ' ' : 'The bus '}reached school at ${timeText(at)}.`, 'school');
  await completeTrip(trip, route, 'REACHED_SCHOOL', user, at);
}

/** Driver phone -> GPS points (a batch: points saved while offline are sent together). */
export const addLocations = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req, req.params.id);
  if (trip.status !== 'ACTIVE') return res.status(409).json({ success: false, message: 'This trip has ended.', data: { ended: true } });
  const raw = Array.isArray(req.body?.points) ? req.body.points.slice(-200) : [];
  const points = cleanPoints(raw, trip.last);
  const phaseOut = () => ({ status: trip.status, phase: trip.phase, nextStopIndex: trip.nextStopIndex });
  if (!points.length) return res.json({ success: true, data: { accepted: 0, trip: phaseOut() } });
  const route = await TransportRoute.findById(trip.routeId).lean();
  const school = await School.findById(trip.schoolId).select('location').lean();
  const settings = await settingsOf(trip.schoolId);
  const seq = sequenceOf(route, trip.direction);
  const last = points[points.length - 1];
  const atSchool = (p) => validPoint(school?.location) && distanceM(p, school.location) <= SCHOOL_RADIUS_M;

  trip.speedKmh = smoothSpeed(trip.speedKmh, points);
  trip.last = { lat: last.lat, lng: last.lng, speed: last.speed ?? null, heading: last.heading ?? null, accuracy: last.accuracy ?? null, at: last.at };
  const path = trip.path || [];
  for (const p of points) if (!path.length || distanceM(path[path.length - 1], p) >= PATH_STEP_M) path.push({ lat: p.lat, lng: p.lng, at: p.at });
  trip.path = path.slice(-PATH_MAX);

  // Workflow C: the driver is still on his way to collect the vehicle — no stops, no parent alerts
  if (trip.phase === 'TO_SCHOOL_FOR_VEHICLE') {
    const hit = points.find(atSchool);
    if (hit) { trip.phase = 'AT_SCHOOL'; trip.reachedSchoolForVehicleAt = hit.at; await logEvent(trip, 'DRIVER_REACHED_SCHOOL', { at: hit.at, note: 'detected by GPS' }); }
    await trip.save();
    return res.json({ success: true, data: { accepted: points.length, trip: phaseOut() } });
  }
  if (trip.phase !== 'ROUTE') { await trip.save(); return res.json({ success: true, data: { accepted: points.length, trip: phaseOut() } }); }

  // the morning trip can only "reach school" after it has been away from the school (a trip that starts at school must not end at once)
  if (!validPoint(school?.location) || points.some((p) => distanceM(p, school.location) > SCHOOL_RADIUS_M * 2)) trip.leftSchool = true;
  const step = advance(seq, trip.nextStopIndex, points);
  trip.nextStopIndex = step.nextIndex;
  trip.passedStops = [...new Set([...(trip.passedStops || []), ...step.passed])];
  if (step.passed.length) await markArrived(trip, route, step.passed, last.at);

  // Arriving-soon alerts: each stop ahead whose ETA is within the alert time (Transport settings), once per stop
  const alerted = new Set(trip.alertedStops || []);
  for (let i = trip.nextStopIndex; i < seq.length; i++) {
    if (alerted.has(seq[i].name)) continue;
    const eta = etaTo(seq, trip.nextStopIndex, last, i, trip.speedKmh);
    if (!eta || eta.minutes > settings.alertMinutes) break;   // later stops are further away
    alerted.add(seq[i].name);
    const rows = (await TripStudent.find({ tripId: trip._id, status: 'WAITING' }).lean()).filter((r) => same(r.stopName, seq[i].name));
    await sendArrival(trip, route, rows, eta);
  }
  trip.alertedStops = [...alerted];
  if (trip.direction === 'FROM_SCHOOL' && seq.length && trip.nextStopIndex >= seq.length && !trip.allStopsPassedAt) trip.allStopsPassedAt = last.at;

  let reached = false;
  if (trip.direction === 'TO_SCHOOL' && trip.leftSchool) {
    const hit = points.find(atSchool);
    if (hit) { reached = true; await finishAtSchool(trip, route, hit.at, null); }
  }
  await trip.save();
  if (!reached) await sendReminders(new Date(), trip);
  // Transport Logistics add-on: over-speed, route deviation, leaving the campus, vehicle's last place
  if (req.tenant?.modules?.has('LOGISTICS') || req.logisticsDevice) await checkTripSafety(trip, route, points, school).catch((e) => console.error('[logistics] safety check:', e.message));
  res.json({ success: true, data: { accepted: points.length, reachedSchool: reached,
    trip: { ...phaseOut(), nextStop: seq[trip.nextStopIndex]?.name || null, passedStops: trip.passedStops } } });
});

/** Driver buttons: REACHED_SCHOOL, VEHICLE_COLLECTED, START_ROUTE, COMPLETE_PICKUP, COMPLETE. */
export const tripAction = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req, req.params.id);
  if (!['DRIVER', 'TRANSPORT_MANAGER'].includes(req.user.role) && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Only the driver or the school admin can change a trip.');
  if (trip.status !== 'ACTIVE') throw new HttpError(409, 'This trip has ended.');
  const route = await TransportRoute.findById(trip.routeId).lean();
  const action = String(req.body?.action || '');
  const now = new Date();
  let msg = '';
  if (action === 'REACHED_SCHOOL') {
    if (trip.phase === 'TO_SCHOOL_FOR_VEHICLE') { trip.phase = 'AT_SCHOOL'; trip.reachedSchoolForVehicleAt = now; await logEvent(trip, 'DRIVER_REACHED_SCHOOL', { userId: req.user._id }); msg = 'Reached school. Collect the vehicle.'; }
    else if (trip.phase === 'ROUTE' && trip.direction === 'TO_SCHOOL') { await finishAtSchool(trip, route, now, req.user); msg = 'Reached school. Trip completed.'; }
    else throw new HttpError(400, 'Not possible now.');
  } else if (action === 'VEHICLE_COLLECTED') {
    if (!['TO_SCHOOL_FOR_VEHICLE', 'AT_SCHOOL'].includes(trip.phase)) throw new HttpError(400, 'Not possible now.');
    if (trip.phase === 'TO_SCHOOL_FOR_VEHICLE') { trip.reachedSchoolForVehicleAt = now; await logEvent(trip, 'DRIVER_REACHED_SCHOOL', { userId: req.user._id }); }
    trip.phase = 'VEHICLE_COLLECTED'; trip.vehicleCollectedAt = now; await logEvent(trip, 'VEHICLE_COLLECTED', { userId: req.user._id });
    msg = 'Vehicle collected. Start the pickup route when you leave.';
  } else if (action === 'START_ROUTE') {
    if (!['TO_SCHOOL_FOR_VEHICLE', 'AT_SCHOOL', 'VEHICLE_COLLECTED'].includes(trip.phase)) throw new HttpError(400, 'The route has already started.');
    if (!trip.vehicleCollectedAt) trip.vehicleCollectedAt = now;
    await beginRoute(trip, route, req.user);
    msg = 'Pickup route started. Parents can now track the bus.';
  } else if (action === 'COMPLETE_PICKUP') {
    if (trip.phase !== 'ROUTE' || trip.direction !== 'TO_SCHOOL') throw new HttpError(400, 'Not possible now.');
    trip.pickupCompletedAt = now;
    const left = await TripStudent.find({ tripId: trip._id, status: { $in: ['WAITING', 'NOTIFIED', 'ACKNOWLEDGED', 'ARRIVED'] } }).lean();
    for (const r of left) await markStudent(trip, route, r, 'MISSED', req.user);
    await logEvent(trip, 'PICKUP_COMPLETED', { userId: req.user._id, note: left.length ? `${left.length} not picked up` : 'all picked up' });
    msg = left.length ? `Pickup completed. ${left.length} student(s) marked as missed.` : 'Pickup completed. Drive to school.';
  } else if (action === 'COMPLETE') {
    await completeTrip(trip, route, req.user.role === 'DRIVER' ? 'DRIVER' : 'ADMIN', req.user);
    msg = 'Trip completed. Location sharing stopped.';
  } else throw new HttpError(400, 'Unknown action.');
  await trip.save();
  res.json({ success: true, message: msg, data: { trip: { _id: trip._id, status: trip.status, phase: trip.phase } } });
});

export const endTrip = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req, req.params.id);
  if (!['DRIVER', 'TRANSPORT_MANAGER'].includes(req.user.role) && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Only the driver or the school admin can end a trip.');
  if (trip.status === 'ACTIVE') { const route = await TransportRoute.findById(trip.routeId).lean(); await completeTrip(trip, route, req.user.role === 'DRIVER' ? 'DRIVER' : 'ADMIN', req.user); await trip.save(); }
  res.json({ success: true, message: 'Trip ended. Location sharing stopped.', data: { trip: { _id: trip._id, status: trip.status, endedAt: trip.endedAt } } });
});

/** Students of a trip, in stop order, with the parent's OK and pickup status (driver / admin / staff). */
export const tripStudents = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req, req.params.id);
  const route = await TransportRoute.findById(trip.routeId).lean();
  const order = (route?.stops || []).map((s) => String(s).toLowerCase());
  if (trip.direction === 'FROM_SCHOOL') order.reverse();
  const rows = await TripStudent.find({ tripId: trip._id }).lean();
  const pos = (r) => { const i = order.indexOf(String(r.stopName).toLowerCase()); return i < 0 ? 999 : i; };
  rows.sort((a, b) => pos(a) - pos(b) || String(a.studentName).localeCompare(b.studentName));
  res.json({ success: true, data: { items: rows.map((r) => ({ _id: r._id, studentId: r.studentId, name: r.studentName, stopName: r.stopName, status: r.status, ackStatus: r.ackStatus,
    notifiedAt: r.notifiedAt || null, ackAt: r.ackAt || null, reminders: r.reminders || 0, arrivedAt: r.arrivedAt || null, pickedAt: r.pickedAt || null, missedAt: r.missedAt || null })) } });
});

export const markTripStudent = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req, req.params.id);
  if (!['DRIVER', 'ATTENDANT', 'TRANSPORT_MANAGER'].includes(req.user.role) && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Only the driver can mark students.');
  if (trip.status !== 'ACTIVE') throw new HttpError(409, 'This trip has ended.');
  const action = String(req.body?.action || '');
  if (!['PICKED_UP', 'DROPPED', 'MISSED', 'UNDO'].includes(action)) throw new HttpError(400, 'Unknown action.');
  if (action === 'PICKED_UP' && trip.direction !== 'TO_SCHOOL') throw new HttpError(400, 'On the evening trip mark students as dropped.');
  if (action === 'DROPPED' && trip.direction !== 'FROM_SCHOOL') throw new HttpError(400, 'On the morning trip mark students as picked up.');
  if (!oidOk(req.params.sid)) throw new HttpError(404, 'Student not found on this trip.');
  const row = await TripStudent.findOne({ _id: req.params.sid, tripId: trip._id }).lean();
  if (!row) throw new HttpError(404, 'Student not found on this trip.');
  const route = await TransportRoute.findById(trip.routeId).lean();
  await markStudent(trip, route, row, action, req.user);
  res.json({ success: true, message: { PICKED_UP: `${row.studentName} picked up.`, DROPPED: `${row.studentName} dropped.`, MISSED: `${row.studentName} marked as missed.`, UNDO: 'Undone.' }[action] });
});

/** Save the map place of a stop (or of the school gate: name "__SCHOOL__") — driver on the spot or admin on the map. */
export const saveStopLocation = asyncHandler(async (req, res) => {
  const { name, lat, lng } = req.body || {};
  if (!validPoint({ lat, lng })) throw new HttpError(400, 'Location is not valid. Wait for GPS and try again.');
  if (!['DRIVER', 'TRANSPORT_MANAGER'].includes(req.user.role) && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Only the driver or the school admin can save stop places.');
  if (name === '__SCHOOL__') {
    if (req.user.role === 'DRIVER' && !(await TransportRoute.exists({ schoolId: req.user.schoolId, driverUserId: req.user._id }))) throw new HttpError(403, 'No route is assigned to you.');
    await School.updateOne({ _id: req.user.schoolId }, { $set: { location: { lat: +lat, lng: +lng } } });
    return res.json({ success: true, message: 'School location saved.' });
  }
  const route = await driverRoute(req, req.params.routeId);
  const stop = (route.stops || []).find((s) => same(s, name));
  if (!stop) throw new HttpError(400, 'Choose one of this route\'s stops.');
  const points = (route.stopPoints || []).filter((p) => !same(p.name, stop));
  points.push({ name: stop, lat: +lat, lng: +lng });
  await TransportRoute.updateOne({ _id: route._id }, { $set: { stopPoints: points } });
  res.json({ success: true, message: `${stop}: place saved.`, data: { stopPoints: points } });
});

// ---------------------------------------------------------------- live views
const PHASE_STATUS = { TO_SCHOOL_FOR_VEHICLE: 'DRIVER_TO_SCHOOL', AT_SCHOOL: 'AT_SCHOOL', VEHICLE_COLLECTED: 'AT_SCHOOL' };

function liveView(route, trip, school, target, settings, mine) {
  const seq = sequenceOf(route, trip?.direction || 'TO_SCHOOL');
  const out = { routeId: route._id, routeName: route.name, routeNumber: route.routeNumber || '', vehicleNo: route.vehicleNo || '', driverName: route.driverName || '', driverPhone: route.driverPhone || '',
    stops: route.stops || [], stopPoints: (route.stopPoints || []).filter(validPoint), schoolLocation: validPoint(school?.location) ? school.location : null, status: 'NOT_STARTED',
    morningStart: route.morningStart || '', eveningStart: route.eveningStart || '', startWorkflow: route.startWorkflow || 'FROM_SCHOOL', routeStatus: route.status || 'ACTIVE' };
  const due = dueStatus(route);
  const tripForDue = due && trip && trip.direction === due.direction && new Date(trip.startedAt) >= new Date(due.scheduledAt.getTime() - 90 * 60000);
  if (due && !tripForDue && !(trip && trip.status === 'ACTIVE')) { out.due = { direction: due.direction, scheduledAt: due.scheduledAt, lateMin: due.lateMin, text: tText(due.scheduledAt) }; if (due.lateMin >= 5) { out.status = 'DELAYED'; return out; } }
  if (!trip) return out;
  const ageSec = trip.last?.at ? Math.round((Date.now() - new Date(trip.last.at)) / 1000) : null;
  const inRoute = trip.status === 'ACTIVE' && (trip.phase || 'ROUTE') === 'ROUTE';
  Object.assign(out, { tripId: trip._id, direction: trip.direction, phase: trip.phase || 'ROUTE', workflow: trip.workflow || 'FROM_SCHOOL', startedAt: trip.startedAt, endedAt: trip.endedAt || null,
    routeStartedAt: trip.routeStartedAt || null, reachedSchoolAt: trip.reachedSchoolAt || null, reachedSchoolForVehicleAt: trip.reachedSchoolForVehicleAt || null, vehicleCollectedAt: trip.vehicleCollectedAt || null,
    pickupCompletedAt: trip.pickupCompletedAt || null,
    bus: trip.last?.lat != null ? { lat: trip.last.lat, lng: trip.last.lng, heading: trip.last.heading, speedKmh: trip.last.speed != null ? Math.round(trip.last.speed * 3.6) : null, at: trip.last.at, ageSec } : null,
    status: trip.status === 'ENDED' ? (trip.reachedSchoolAt ? 'REACHED_SCHOOL' : 'ENDED') : PHASE_STATUS[trip.phase] || (!trip.last?.at ? 'STARTING' : ageSec > STALE_SEC ? 'NO_SIGNAL' : 'ON_THE_WAY'),
    nextStop: inRoute ? seq[trip.nextStopIndex]?.name || null : null, passedStops: trip.passedStops || [], path: (trip.path || []).slice(-400).map((p) => [p.lat, p.lng]) });
  // a parent's own child on this trip: pickup / drop status and the OK on the arrival alert
  if (mine) {
    out.child = { status: mine.status, ackStatus: mine.ackStatus, notifiedAt: mine.notifiedAt || null, ackAt: mine.ackAt || null, arrivedAt: mine.arrivedAt || null, pickedAt: mine.pickedAt || null, tripStudentId: mine._id };
    if (inRoute && mine.status === 'ARRIVED') out.status = 'BUS_ARRIVED';
    if (mine.status === 'PICKED_UP') out.status = trip.status === 'ACTIVE' ? 'PICKED_UP' : out.status;
    if (mine.status === 'DROPPED') out.status = 'DROPPED';
    if (mine.status === 'MISSED') out.status = trip.status === 'ACTIVE' ? 'MISSED' : out.status;
  }
  if (target && inRoute && trip.last?.lat != null) {
    const i = seq.findIndex((s) => same(s.name, target));
    if (i >= 0) {
      const eta = etaTo(seq, trip.nextStopIndex, trip.last, i, trip.speedKmh);
      out.myStop = { name: seq[i].name, lat: seq[i].lat, lng: seq[i].lng, passed: !eta, eta };
      // the way from the bus to the child's stop, through the stops still ahead (drawn on the parent's map)
      if (eta) out.ahead = [[trip.last.lat, trip.last.lng], ...seq.slice(trip.nextStopIndex, i + 1).map((s) => [s.lat, s.lng])];
      if (eta && out.status === 'ON_THE_WAY' && eta.minutes <= (settings?.alertMinutes || 10)) out.status = 'APPROACHING';
    } else out.myStop = { name: target, missingPlace: true };
  }
  if (inRoute && trip.direction === 'TO_SCHOOL' && trip.last?.lat != null) out.schoolEta = etaToPoint(seq, trip.nextStopIndex, trip.last, school?.location, trip.speedKmh);
  return out;
}

const recentTrips = (schoolId, routeIds) => TransportTrip.find({ schoolId, ...(routeIds ? { routeId: { $in: routeIds } } : {}), $or: [{ status: 'ACTIVE' }, { endedAt: { $gte: new Date(Date.now() - 3 * 3600e3) } }] }).sort({ startedAt: -1 }).lean();
const pickTrip = (trips, routeId) => trips.find((t) => String(t.routeId) === String(routeId) && t.status === 'ACTIVE') || trips.find((t) => String(t.routeId) === String(routeId)) || null;

/** Parent / student: each child's bus, ETA, status and any alert waiting for OK. */
export const myBus = asyncHandler(async (req, res) => {
  const family = await loadFamily(req);
  if (!family) throw new HttpError(403, 'Only parents and students can track their bus here.');
  const kids = await Student.find({ schoolId: req.user.schoolId, _id: { $in: family.studentIds || [] }, status: 'ACTIVE' }).select('name transportRouteId transportStop transportDropStop transportRequired transportStatus').lean();
  const rides = (k) => k.transportRouteId && k.transportRequired !== false && k.transportStatus !== 'SUSPENDED';
  const routeIds = [...new Set(kids.filter(rides).map((k) => String(k.transportRouteId)))];
  const [routes, trips, school, settings, homes] = await Promise.all([
    TransportRoute.find({ schoolId: req.user.schoolId, _id: { $in: routeIds } }).lean(), recentTrips(req.user.schoolId, routeIds),
    School.findById(req.user.schoolId).select('location').lean(), settingsOf(req.user.schoolId),
    StudentLocation.find({ schoolId: req.user.schoolId, studentId: { $in: kids.map((k) => k._id) } }).lean(),
  ]);
  const tripRows = await TripStudent.find({ tripId: { $in: trips.map((t) => t._id) }, studentId: { $in: kids.map((k) => k._id) } }).lean();
  const items = kids.map((k) => {
    const home = homes.find((h) => String(h.studentId) === String(k._id));
    const homeOut = home && validPoint(home) ? { lat: home.lat, lng: home.lng, address: home.address || '', status: home.status } : null;
    const route = rides(k) && routes.find((r) => String(r._id) === String(k.transportRouteId));
    if (!route) return { studentId: k._id, studentName: k.name, noBus: true, home: homeOut };
    const trip = pickTrip(trips, route._id);
    const mine = trip && tripRows.find((r) => String(r.tripId) === String(trip._id) && String(r.studentId) === String(k._id));
    const stop = stopFor(k, trip?.direction || 'TO_SCHOOL');
    return { studentId: k._id, studentName: k.name, stopName: stop, pickupStop: k.transportStop || '', dropStop: k.transportDropStop || k.transportStop || '', home: homeOut,
      ...liveView(route, trip, school, stop, settings, mine) };
  });
  const pendingAck = items.filter((i) => i.child?.ackStatus === 'PENDING').map((i) => ({ studentId: i.studentId, studentName: i.studentName, stopName: i.stopName, eta: i.myStop?.eta || null, routeName: i.routeName, vehicleNo: i.vehicleNo }));
  res.json({ success: true, data: { items, pendingAck, alertMinutes: settings.alertMinutes } });
});

/** Parent taps OK on "School Bus Arriving Soon". */
export const acknowledgeAlert = asyncHandler(async (req, res) => {
  const family = await loadFamily(req);
  if (!family) throw new HttpError(403, 'Only parents can confirm bus alerts.');
  let ids = (family.studentIds || []).map(String);
  if (req.body?.studentId) ids = ids.filter((id) => id === String(req.body.studentId));
  const n = await acknowledge(req.user, ids);
  res.json({ success: true, message: n ? 'Thank you. The driver can see that you are ready.' : 'Nothing is waiting for your OK.', data: { acknowledged: n } });
});

/** Admin / staff monitoring: every route, running trips with their students, and the day's numbers. */
export const liveBuses = asyncHandler(async (req, res) => {
  const [routes, trips, school, settings] = await Promise.all([
    TransportRoute.find({ schoolId: req.user.schoolId }).sort({ name: 1 }).lean(), recentTrips(req.user.schoolId),
    School.findById(req.user.schoolId).select('location').lean(), settingsOf(req.user.schoolId),
  ]);
  const active = trips.filter((t) => t.status === 'ACTIVE');
  const dayStart = new Date(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10) + 'T00:00:00+05:30');
  const [rows, todayRows, riders] = await Promise.all([
    TripStudent.find({ tripId: { $in: trips.map((t) => t._id) } }).lean(),
    TripStudent.find({ schoolId: req.user.schoolId, createdAt: { $gte: dayStart } }).select('status').lean(),
    Student.countDocuments({ schoolId: req.user.schoolId, status: 'ACTIVE', transportRouteId: { $ne: null }, transportRequired: { $ne: false }, transportStatus: { $ne: 'SUSPENDED' } }),
  ]);
  const items = routes.map((r) => {
    const trip = pickTrip(trips, r._id);
    const v = liveView(r, trip, school, null, settings);
    if (trip) {
      const mine = rows.filter((x) => String(x.tripId) === String(trip._id));
      v.students = mine.map((x) => ({ _id: x._id, name: x.studentName, stopName: x.stopName, status: x.status, ackStatus: x.ackStatus, ackAt: x.ackAt || null, pickedAt: x.pickedAt || null, reminders: x.reminders || 0 }));
      v.counts = { total: mine.length, picked: mine.filter((x) => ['PICKED_UP', 'DROPPED'].includes(x.status)).length, waiting: mine.filter((x) => ['WAITING', 'NOTIFIED', 'ACKNOWLEDGED', 'ARRIVED'].includes(x.status)).length,
        pendingAck: mine.filter((x) => x.ackStatus === 'PENDING').length, missed: mine.filter((x) => x.status === 'MISSED').length };
    }
    return v;
  });
  const activeRows = rows.filter((x) => active.some((t) => String(t._id) === String(x.tripId)));
  const stats = {
    activeVehicles: active.length, activeDrivers: new Set(active.map((t) => String(t.driverUserId))).size, activeRoutes: routes.filter((r) => r.status !== 'INACTIVE').length,
    studentsUsingTransport: riders,
    goingToSchool: active.filter((t) => ['TO_SCHOOL_FOR_VEHICLE', 'AT_SCHOOL', 'VEHICLE_COLLECTED'].includes(t.phase)).length,
    onPickupRoutes: active.filter((t) => (t.phase || 'ROUTE') === 'ROUTE' && t.direction === 'TO_SCHOOL').length,
    onDropRoutes: active.filter((t) => (t.phase || 'ROUTE') === 'ROUTE' && t.direction === 'FROM_SCHOOL').length,
    pickedUpToday: todayRows.filter((x) => x.status === 'PICKED_UP').length, droppedToday: todayRows.filter((x) => x.status === 'DROPPED').length,
    waiting: activeRows.filter((x) => ['WAITING', 'NOTIFIED', 'ACKNOWLEDGED', 'ARRIVED'].includes(x.status)).length,
    pendingAck: activeRows.filter((x) => x.ackStatus === 'PENDING').length,
  };
  res.json({ success: true, data: { items, stats, schoolLocation: validPoint(school?.location) ? school.location : null } });
});

/** Admin / staff: each route's on-time, late and missed trips over the last 7 (or ?days=) days. */
export const punctualityReport = asyncHandler(async (req, res) => {
  const days = Math.min(31, Math.max(1, parseInt(req.query.days, 10) || 7));
  res.json({ success: true, data: { days, items: await punctuality(req.user.schoolId, days) } });
});

/** Activity history: ?date=YYYY-MM-DD (India) &routeId= &tripId= &studentId= */
export const history = asyncHandler(async (req, res) => {
  const q = { schoolId: req.user.schoolId };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  if (oidOk(req.query.tripId)) q.tripId = req.query.tripId;
  else q.at = { $gte: new Date(`${date}T00:00:00+05:30`), $lte: new Date(`${date}T23:59:59+05:30`) };
  if (oidOk(req.query.routeId)) q.routeId = req.query.routeId;
  if (oidOk(req.query.studentId)) q.studentId = req.query.studentId;
  const rows = await TransportEvent.find(q).sort({ at: -1 }).limit(500).lean();
  const [students, users, routes] = await Promise.all([
    Student.find({ _id: { $in: rows.map((r) => r.studentId).filter(Boolean) } }).select('name').lean(),
    User.find({ _id: { $in: rows.map((r) => r.userId).filter(Boolean) } }).select('name role').lean(),
    TransportRoute.find({ schoolId: req.user.schoolId, _id: { $in: rows.map((r) => r.routeId).filter(Boolean) } }).select('name vehicleNo').lean(),
  ]);
  const nm = (list, id) => list.find((x) => String(x._id) === String(id));
  res.json({ success: true, data: { date, items: rows.map((r) => ({ _id: r._id, type: r.type, at: r.at, note: r.note || '', status: r.status || '', tripId: r.tripId,
    routeName: nm(routes, r.routeId)?.name || '', studentName: nm(students, r.studentId)?.name || '', userName: nm(users, r.userId)?.name || '', userRole: nm(users, r.userId)?.role || '' })) } });
});

// ---------------------------------------------------------------- home locations
const locOut = (l) => (l ? { address: l.address || '', lat: l.lat, lng: l.lng, status: l.status, source: l.source, confirmedAt: l.confirmedAt || null, updatedAt: l.updatedAt || null } : null);
function checkPoint(b) {
  if (!validPoint(b)) throw new HttpError(400, 'Choose the location on the map first.');
  return { lat: +(+b.lat).toFixed(6), lng: +(+b.lng).toFixed(6), address: String(b.address || '').trim().slice(0, 300) };
}

/** Parent: each child, whether it uses the bus, and its home location (confirmed / pending). */
export const myLocations = asyncHandler(async (req, res) => {
  const family = await loadFamily(req);
  if (!family) throw new HttpError(403, 'Only parents can set the home location.');
  const kids = await Student.find({ schoolId: req.user.schoolId, _id: { $in: family.studentIds || [] }, status: 'ACTIVE' }).select('name classId transportRouteId transportStop transportRequired transportStatus address').lean();
  const [locs, classes, routes, settings] = await Promise.all([
    StudentLocation.find({ schoolId: req.user.schoolId, studentId: { $in: kids.map((k) => k._id) } }).lean(),
    ClassRoom.find({ _id: { $in: kids.map((k) => k.classId).filter(Boolean) } }).select('name section').lean(),
    TransportRoute.find({ schoolId: req.user.schoolId, _id: { $in: kids.map((k) => k.transportRouteId).filter(Boolean) } }).select('name').lean(),
    settingsOf(req.user.schoolId),
  ]);
  res.json({ success: true, data: { collectLocation: settings.collectLocation, items: kids.map((k) => {
    const c = classes.find((x) => String(x._id) === String(k.classId));
    return { studentId: k._id, name: k.name, className: c ? `${c.name}${c.section ? ' - ' + c.section : ''}` : '', schoolAddress: k.address || '',
      usesBus: !!k.transportRouteId && k.transportRequired !== false && k.transportStatus !== 'SUSPENDED', routeName: routes.find((r) => String(r._id) === String(k.transportRouteId))?.name || '',
      stopName: k.transportStop || '', location: locOut(locs.find((l) => String(l.studentId) === String(k._id))) };
  }) } });
});

export const saveMyLocation = asyncHandler(async (req, res) => {
  const family = await loadFamily(req);
  if (!family || req.user.role !== 'PARENT') throw new HttpError(403, 'Only parents can set the home location.');
  if (!(family.studentIds || []).map(String).includes(String(req.params.studentId))) throw new HttpError(403, 'This is not your child.');
  const p = checkPoint(req.body || {});
  const parent = await Parent.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id').lean();
  const student = await Student.findById(req.params.studentId).select('branchId').lean();
  const source = req.body?.source === 'GPS' ? 'GPS' : 'MANUAL';
  // "apply to all": the same home for brothers / sisters
  const ids = req.body?.allChildren ? (family.studentIds || []).map(String) : [String(req.params.studentId)];
  for (const id of ids) {
    await StudentLocation.updateOne({ schoolId: req.user.schoolId, studentId: id },
      { $set: { ...p, status: 'CONFIRMED', source, confirmedAt: new Date(), parentId: parent?._id, parentUserId: req.user._id, updatedBy: req.user._id },
        $setOnInsert: { branchId: student?.branchId } }, { upsert: true });
  }
  res.json({ success: true, message: ids.length > 1 ? `Home location confirmed for ${ids.length} children.` : 'Home location confirmed. Thank you.', data: { location: { ...p, status: 'CONFIRMED', source } } });
});

/** Admin / staff: student home locations with filters. ?q= &classId= &section= &transport=yes|no &location=confirmed|pending|none */
export const studentLocations = asyncHandler(async (req, res) => {
  const q = { schoolId: req.user.schoolId, status: 'ACTIVE' };
  if (req.user.branchId && !isSchoolAdminRole(req.user)) q.branchId = req.user.branchId;
  const text = String(req.query.q || '').trim();
  if (text) { const rx = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); q.$or = [{ name: rx }, { admissionNo: rx }]; }
  let classIds = null;
  if (oidOk(req.query.classId)) classIds = [String(req.query.classId)];
  if (req.query.section) {
    const cls = await ClassRoom.find({ schoolId: req.user.schoolId, section: new RegExp(`^${String(req.query.section).replace(/[.*+?^${}()|[\]\\]/g, '')}$`, 'i') }).select('_id').lean();
    const ids = cls.map((c) => String(c._id));
    classIds = classIds ? classIds.filter((id) => ids.includes(id)) : ids;
  }
  if (classIds) q.classId = { $in: classIds };
  if (req.query.transport === 'yes') Object.assign(q, { transportRouteId: { $ne: null }, transportRequired: { $ne: false }, transportStatus: { $ne: 'SUSPENDED' } });
  if (req.query.transport === 'no') q.$and = [{ $or: [{ transportRouteId: null }, { transportRequired: false }, { transportStatus: 'SUSPENDED' }] }];
  const students = await Student.find(q).select('name admissionNo classId transportRouteId transportStop transportDropStop transportRequired transportStatus transportFeeApplicable transportFeeAmount address').sort({ name: 1 }).limit(1000).lean();
  const [locs, classes, routes] = await Promise.all([
    StudentLocation.find({ schoolId: req.user.schoolId, studentId: { $in: students.map((s) => s._id) } }).lean(),
    ClassRoom.find({ _id: { $in: students.map((s) => s.classId).filter(Boolean) } }).select('name section').lean(),
    TransportRoute.find({ schoolId: req.user.schoolId }).select('name vehicleNo driverName driverUserId').lean(),
  ]);
  let items = students.map((s) => {
    const c = classes.find((x) => String(x._id) === String(s.classId));
    const r = routes.find((x) => String(x._id) === String(s.transportRouteId));
    const l = locs.find((x) => String(x.studentId) === String(s._id));
    return { studentId: s._id, name: s.name, admissionNo: s.admissionNo || '', className: c ? c.name : '', section: c?.section || '', address: s.address || '',
      usesTransport: !!s.transportRouteId && s.transportRequired !== false && s.transportStatus !== 'SUSPENDED',
      routeId: s.transportRouteId || null, routeName: r?.name || '', vehicleNo: r?.vehicleNo || '', driverName: r?.driverName || '', pickupStop: s.transportStop || '', dropStop: s.transportDropStop || s.transportStop || '',
      transportStatus: s.transportStatus || 'ACTIVE', feeApplicable: s.transportFeeApplicable !== false, feeAmount: s.transportFeeAmount || null, location: locOut(l) };
  });
  if (req.query.location === 'confirmed') items = items.filter((i) => i.location?.status === 'CONFIRMED');
  if (req.query.location === 'pending') items = items.filter((i) => i.location && i.location.status !== 'CONFIRMED');
  if (req.query.location === 'none') items = items.filter((i) => !i.location);
  const sections = [...new Set((await ClassRoom.find({ schoolId: req.user.schoolId }).select('section').lean()).map((c) => c.section).filter(Boolean))].sort();
  res.json({ success: true, data: { items, sections, total: items.length, withLocation: items.filter((i) => i.location).length } });
});

export const saveStudentLocation = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.studentId)) throw new HttpError(404, 'Student not found.');
  const student = await Student.findOne({ _id: req.params.studentId, schoolId: req.user.schoolId }).select('branchId').lean();
  if (!student) throw new HttpError(404, 'Student not found.');
  if (req.body?.remove) { await StudentLocation.deleteOne({ schoolId: req.user.schoolId, studentId: student._id }); return res.json({ success: true, message: 'Location removed.' }); }
  const p = checkPoint(req.body || {});
  await StudentLocation.updateOne({ schoolId: req.user.schoolId, studentId: student._id },
    { $set: { ...p, status: req.body?.status === 'PENDING' ? 'PENDING' : 'CONFIRMED', source: 'ADMIN', confirmedAt: new Date(), updatedBy: req.user._id }, $setOnInsert: { branchId: student.branchId } }, { upsert: true });
  res.json({ success: true, message: 'Student location saved.' });
});

// ---------------------------------------------------------------- assignment history
const ASSIGN_KEYS = ['transportRouteId', 'transportStop', 'transportDropStop', 'transportRequired', 'transportFeeApplicable', 'transportFeeAmount', 'transportStatus'];
/** Called after a student is created / updated: records a change of the transport assignment. */
export async function recordAssignment(req, student, existing) {
  const pick = (s) => Object.fromEntries(ASSIGN_KEYS.map((k) => [k, s?.[k] == null ? null : String(s[k])]));
  const from = existing ? pick(existing) : null, to = pick(student);
  if (from && ASSIGN_KEYS.every((k) => from[k] === to[k])) return;
  if (!from && !to.transportRouteId) return;
  await TransportAssignment.create({ schoolId: student.schoolId, branchId: student.branchId, studentId: student._id, changedBy: req.user?._id, from, to }).catch(() => {});
}
export const assignmentHistory = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.studentId)) throw new HttpError(404, 'Student not found.');
  const rows = await TransportAssignment.find({ schoolId: req.user.schoolId, studentId: req.params.studentId }).sort({ at: -1 }).limit(100).lean();
  const ids = [...new Set(rows.flatMap((r) => [r.from?.transportRouteId, r.to?.transportRouteId]).filter((x) => x && oidOk(x)))];
  const [routes, users] = await Promise.all([TransportRoute.find({ _id: { $in: ids } }).select('name').lean(), User.find({ _id: { $in: rows.map((r) => r.changedBy).filter(Boolean) } }).select('name').lean()]);
  const rn = (id) => routes.find((r) => String(r._id) === String(id))?.name || (id ? 'Deleted route' : '—');
  const view = (x) => x && { route: rn(x.transportRouteId), pickupStop: x.transportStop || '', dropStop: x.transportDropStop || '', required: x.transportRequired !== 'false',
    feeApplicable: x.transportFeeApplicable !== 'false', feeAmount: x.transportFeeAmount ? +x.transportFeeAmount : null, status: x.transportStatus || 'ACTIVE' };
  res.json({ success: true, data: { items: rows.map((r) => ({ at: r.at, by: users.find((u) => String(u._id) === String(r.changedBy))?.name || '', from: view(r.from), to: view(r.to) })) } });
});

// minute job hook (app.js → runDueJobs → transport.jobs.js)
export { sendReminders };
