// School bus live tracking.
//   Driver (role DRIVER, mobile app): sees his route, starts a trip, his phone sends GPS points, ends the trip,
//                                     and can save the place of a stop / the school gate on the spot.
//   Parent / student:                 where the child's bus is now, ETA to the child's stop, trip status.
//   School admin / staff:             all buses on one live map.
// Pushes: trip started, bus about 5 minutes (or 1 km) from the child's stop, bus reached school.
import mongoose from 'mongoose';
import { Parent, Student } from '../models/academic.models.js';
import { Notification, TransportRoute, TransportTrip } from '../models/ops.models.js';
import School from '../models/School.js';
import { loadFamily } from '../utils/family.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import { dueStatus, punctuality, recordTripStart, timeText as tText } from './transport.jobs.js';
import {
  ALERT_DIST_M, ALERT_ETA_MIN, SCHOOL_RADIUS_M, advance, cleanPoints, distanceM, etaTo, etaToPoint, sequenceOf, smoothSpeed, validPoint,
} from '../utils/busEta.js';

const PATH_MAX = 3000, PATH_STEP_M = 15, STALE_SEC = 120;
const DIR_TEXT = { TO_SCHOOL: 'morning trip to school', FROM_SCHOOL: 'evening trip home' };
const timeText = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const oidOk = (id) => mongoose.isValidObjectId(id);
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** Google Maps key for the map screens (kept in Hostinger env GOOGLE_MAPS_KEY, never in GitHub). */
export const mapConfig = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('location name address city state').lean();
  // the address lets the map open near the school before the gate is pinned
  const schoolAddress = [school?.address, school?.city, school?.state].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  res.json({ success: true, data: { googleMapsKey: process.env.GOOGLE_MAPS_KEY || '', schoolLocation: validPoint(school?.location) ? school.location : null,
    schoolName: school?.name || '', schoolAddress, schoolCity: [school?.city, school?.state].filter(Boolean).join(', ') } });
});

/** Parent / student logins of the students on a route (optionally only those at one stop). */
async function routeFamilies(schoolId, routeId, stopName) {
  const students = await Student.find({ schoolId, transportRouteId: routeId, status: 'ACTIVE' }).select('name parentIds userId transportStop').lean();
  const picked = stopName ? students.filter((s) => same(s.transportStop, stopName)) : students;
  const parents = await Parent.find({ schoolId, _id: { $in: picked.flatMap((s) => s.parentIds || []) }, userId: { $ne: null } }).select('_id userId').lean();
  const byParent = new Map(parents.map((p) => [String(p._id), p.userId]));
  return [...new Set(picked.flatMap((s) => [...(s.parentIds || []).map((id) => byParent.get(String(id))), s.userId]).filter(Boolean).map(String))];
}
async function notifyFamilies(trip, route, users, title, body, key) {
  if (!users.length) return;
  await Notification.create({ schoolId: trip.schoolId, branchId: trip.branchId, title, body, audience: 'TARGETED', recipientUserIds: users,
    fromDate: new Date(), toDate: new Date(Date.now() + 864e5), source: 'TRANSPORT', reminderKey: `bus:${trip._id}:${key}`, createdBy: trip.driverUserId });
}

async function driverRoute(req, routeId) {
  if (!oidOk(routeId)) throw new HttpError(404, 'Route not found.');
  const route = await TransportRoute.findOne({ _id: routeId, schoolId: req.user.schoolId }).lean();
  if (!route) throw new HttpError(404, 'Route not found.');
  if (req.user.role === 'DRIVER' && String(route.driverUserId) !== String(req.user._id)) throw new HttpError(403, 'This route is not assigned to you.');
  return route;
}

/** Driver home: his route(s), any trip already running, stops and school place. */
export const driverHome = asyncHandler(async (req, res) => {
  const routes = await TransportRoute.find({ schoolId: req.user.schoolId, driverUserId: req.user._id }).select('name vehicleNo stops stopPoints morningStart eveningStart runDays').sort({ name: 1 }).lean();
  const [trips, school] = await Promise.all([
    TransportTrip.find({ schoolId: req.user.schoolId, driverUserId: req.user._id, status: 'ACTIVE' }).select('-path').lean(),
    School.findById(req.user.schoolId).select('name location').lean(),
  ]);
  res.json({ success: true, data: { routes: routes.map((r) => ({ ...r, activeTrip: trips.find((t) => String(t.routeId) === String(r._id)) || null, due: dueStatus(r) })),
    schoolName: school?.name || '', schoolLocation: validPoint(school?.location) ? school.location : null } });
});

export const startTrip = asyncHandler(async (req, res) => {
  const { routeId, direction } = req.body || {};
  if (!['TO_SCHOOL', 'FROM_SCHOOL'].includes(direction)) throw new HttpError(400, 'Choose morning (to school) or evening (from school).');
  const route = await driverRoute(req, routeId);
  const running = await TransportTrip.findOne({ schoolId: req.user.schoolId, routeId: route._id, status: 'ACTIVE' }).select('-path').lean();
  if (running) {
    if (String(running.driverUserId) === String(req.user._id) && running.direction === direction) return res.json({ success: true, message: 'Trip already running.', data: { trip: running } });
    throw new HttpError(409, 'A trip is already running on this route. End it first.');
  }
  const trip = await TransportTrip.create({ schoolId: req.user.schoolId, branchId: route.branchId, routeId: route._id, driverUserId: req.user._id, direction, startedAt: new Date(), createdBy: req.user._id });
  // on time or late against the route's start time (punctuality report); stops the "start your trip" reminders
  const sched = await recordTripStart(route, trip);
  if (sched) { trip.scheduledAt = sched.scheduledAt; trip.lateMin = sched.lateMin; await trip.save(); }
  const users = await routeFamilies(req.user.schoolId, route._id);
  await notifyFamilies(trip, route, users, `Bus started – ${route.name}`,
    `${route.vehicleNo ? route.vehicleNo + ' ' : ''}started the ${DIR_TEXT[direction]} at ${timeText(trip.startedAt)}. Open Track bus to see it live.`, 'start');
  res.status(201).json({ success: true, message: 'Trip started. Keep the app running; location is shared until you end the trip.', data: { trip: trip.toObject() } });
});

async function ownTrip(req, id) {
  if (!oidOk(id)) throw new HttpError(404, 'Trip not found.');
  const trip = await TransportTrip.findOne({ _id: id, schoolId: req.user.schoolId });
  if (!trip) throw new HttpError(404, 'Trip not found.');
  if (req.user.role === 'DRIVER' && String(trip.driverUserId) !== String(req.user._id)) throw new HttpError(403, 'This is not your trip.');
  return trip;
}

/** Driver phone -> GPS points (a batch: points saved while offline are sent together). */
export const addLocations = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req, req.params.id);
  if (trip.status !== 'ACTIVE') return res.status(409).json({ success: false, message: 'This trip has ended.', data: { ended: true } });
  const raw = Array.isArray(req.body?.points) ? req.body.points.slice(-200) : [];
  const points = cleanPoints(raw, trip.last);
  if (!points.length) return res.json({ success: true, data: { accepted: 0, trip: { status: trip.status, nextStopIndex: trip.nextStopIndex } } });
  const route = await TransportRoute.findById(trip.routeId).lean();
  const school = await School.findById(trip.schoolId).select('location').lean();
  const seq = sequenceOf(route, trip.direction);
  const last = points[points.length - 1];

  trip.speedKmh = smoothSpeed(trip.speedKmh, points);
  const step = advance(seq, trip.nextStopIndex, points);
  trip.nextStopIndex = step.nextIndex;
  trip.passedStops = [...new Set([...(trip.passedStops || []), ...step.passed])];
  trip.last = { lat: last.lat, lng: last.lng, speed: last.speed ?? null, heading: last.heading ?? null, accuracy: last.accuracy ?? null, at: last.at };
  const path = trip.path || [];
  for (const p of points) if (!path.length || distanceM(path[path.length - 1], p) >= PATH_STEP_M) path.push({ lat: p.lat, lng: p.lng, at: p.at });
  trip.path = path.slice(-PATH_MAX);

  // Arriving-soon alerts: each stop ahead whose ETA is 5 min or less (or within 1 km), once per trip
  const alerted = new Set(trip.alertedStops || []);
  for (let i = trip.nextStopIndex; i < seq.length; i++) {
    if (alerted.has(seq[i].name)) continue;
    const eta = etaTo(seq, trip.nextStopIndex, last, i, trip.speedKmh);
    if (!eta || (eta.minutes > ALERT_ETA_MIN && eta.meters > ALERT_DIST_M)) break;   // later stops are further away
    alerted.add(seq[i].name);
    if (trip.direction === 'TO_SCHOOL' || trip.direction === 'FROM_SCHOOL') {
      const users = await routeFamilies(trip.schoolId, trip.routeId, seq[i].name);
      await notifyFamilies(trip, route, users, `Bus arriving – ${seq[i].name}`,
        `${route.name}${route.vehicleNo ? ' (' + route.vehicleNo + ')' : ''} is about ${eta.minutes} min away from ${seq[i].name}. Please be ready at the stop.`, `near:${seq[i].name}`);
    }
  }
  trip.alertedStops = [...alerted];
  // evening trip: all stops passed → it ends by itself 10 minutes later if the driver forgets (transport.jobs.js)
  if (trip.direction === 'FROM_SCHOOL' && seq.length && trip.nextStopIndex >= seq.length && !trip.allStopsPassedAt) trip.allStopsPassedAt = last.at;

  // Morning trip: reaching the school gate ends the trip
  let reached = false;
  if (trip.direction === 'TO_SCHOOL' && validPoint(school?.location) && points.some((p) => distanceM(p, school.location) <= SCHOOL_RADIUS_M)) {
    reached = true;
    trip.reachedSchoolAt = last.at; trip.status = 'ENDED'; trip.endedAt = new Date(); trip.endReason = 'REACHED_SCHOOL';
    const users = await routeFamilies(trip.schoolId, trip.routeId);
    await notifyFamilies(trip, route, users, `Bus reached school – ${route.name}`, `${route.vehicleNo ? route.vehicleNo + ' ' : 'The bus '}reached school at ${timeText(last.at)}.`, 'school');
  }
  await trip.save();
  res.json({ success: true, data: { accepted: points.length, reachedSchool: reached,
    trip: { status: trip.status, nextStopIndex: trip.nextStopIndex, nextStop: seq[trip.nextStopIndex]?.name || null, passedStops: trip.passedStops } } });
});

export const endTrip = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req, req.params.id);
  if (req.user.role !== 'DRIVER' && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Only the driver or the school admin can end a trip.');
  if (trip.status === 'ACTIVE') { trip.status = 'ENDED'; trip.endedAt = new Date(); trip.endReason = req.user.role === 'DRIVER' ? 'DRIVER' : 'ADMIN'; await trip.save(); }
  res.json({ success: true, message: 'Trip ended. Location sharing stopped.', data: { trip: { _id: trip._id, status: trip.status, endedAt: trip.endedAt } } });
});

/** Save the map place of a stop (or of the school gate: name "__SCHOOL__") — driver on the spot or admin on the map. */
export const saveStopLocation = asyncHandler(async (req, res) => {
  const { name, lat, lng } = req.body || {};
  if (!validPoint({ lat, lng })) throw new HttpError(400, 'Location is not valid. Wait for GPS and try again.');
  if (req.user.role !== 'DRIVER' && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Only the driver or the school admin can save stop places.');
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

function liveView(route, trip, school, target) {
  const seq = sequenceOf(route, trip?.direction || 'TO_SCHOOL');
  const out = { routeId: route._id, routeName: route.name, vehicleNo: route.vehicleNo || '', driverName: route.driverName || '', driverPhone: route.driverPhone || '',
    stops: route.stops || [], stopPoints: (route.stopPoints || []).filter(validPoint), schoolLocation: validPoint(school?.location) ? school.location : null, status: 'NOT_STARTED',
    morningStart: route.morningStart || '', eveningStart: route.eveningStart || '' };
  // not started yet: is it due? (start time passed → DELAYED)
  const due = dueStatus(route);
  const tripForDue = due && trip && trip.direction === due.direction && new Date(trip.startedAt) >= new Date(due.scheduledAt.getTime() - 90 * 60000);
  if (due && !tripForDue && !(trip && trip.status === 'ACTIVE')) { out.due = { direction: due.direction, scheduledAt: due.scheduledAt, lateMin: due.lateMin, text: tText(due.scheduledAt) }; if (due.lateMin >= 5) { out.status = 'DELAYED'; return out; } }
  if (!trip) return out;
  const ageSec = trip.last?.at ? Math.round((Date.now() - new Date(trip.last.at)) / 1000) : null;
  Object.assign(out, { tripId: trip._id, direction: trip.direction, startedAt: trip.startedAt, endedAt: trip.endedAt || null, reachedSchoolAt: trip.reachedSchoolAt || null,
    bus: trip.last?.lat != null ? { lat: trip.last.lat, lng: trip.last.lng, heading: trip.last.heading, speedKmh: trip.last.speed != null ? Math.round(trip.last.speed * 3.6) : null, at: trip.last.at, ageSec } : null,
    status: trip.status === 'ENDED' ? (trip.reachedSchoolAt ? 'REACHED_SCHOOL' : 'ENDED') : !trip.last?.at ? 'STARTING' : ageSec > STALE_SEC ? 'NO_SIGNAL' : 'ON_THE_WAY',
    nextStop: seq[trip.nextStopIndex]?.name || null, passedStops: trip.passedStops || [], path: (trip.path || []).slice(-400).map((p) => [p.lat, p.lng]) });
  if (target && trip.status === 'ACTIVE' && trip.last?.lat != null) {
    const i = seq.findIndex((s) => same(s.name, target));
    if (i >= 0) {
      const eta = etaTo(seq, trip.nextStopIndex, trip.last, i, trip.speedKmh);
      out.myStop = { name: seq[i].name, lat: seq[i].lat, lng: seq[i].lng, passed: !eta, eta };
    } else out.myStop = { name: target, missingPlace: true };
  }
  if (trip.status === 'ACTIVE' && trip.direction === 'TO_SCHOOL' && trip.last?.lat != null) out.schoolEta = etaToPoint(seq, trip.nextStopIndex, trip.last, school?.location, trip.speedKmh);
  return out;
}

/** Parent / student: each child's bus. */
export const myBus = asyncHandler(async (req, res) => {
  const family = await loadFamily(req);
  if (!family) throw new HttpError(403, 'Only parents and students can track their bus here.');
  const kids = await Student.find({ schoolId: req.user.schoolId, _id: { $in: family.studentIds || [] }, status: 'ACTIVE' }).select('name transportRouteId transportStop').lean();
  const routeIds = [...new Set(kids.map((k) => k.transportRouteId).filter(Boolean).map(String))];
  const [routes, trips, school] = await Promise.all([
    TransportRoute.find({ schoolId: req.user.schoolId, _id: { $in: routeIds } }).lean(),
    TransportTrip.find({ schoolId: req.user.schoolId, routeId: { $in: routeIds }, $or: [{ status: 'ACTIVE' }, { endedAt: { $gte: new Date(Date.now() - 3 * 3600e3) } }] }).sort({ startedAt: -1 }).lean(),
    School.findById(req.user.schoolId).select('location').lean(),
  ]);
  const items = kids.map((k) => {
    const route = routes.find((r) => String(r._id) === String(k.transportRouteId));
    if (!route) return { studentId: k._id, studentName: k.name, noBus: true };
    const trip = trips.find((t) => String(t.routeId) === String(route._id) && t.status === 'ACTIVE') || trips.find((t) => String(t.routeId) === String(route._id)) || null;
    return { studentId: k._id, studentName: k.name, stopName: k.transportStop || '', ...liveView(route, trip, school, k.transportStop) };
  });
  res.json({ success: true, data: { items } });
});

/** School admin / staff: every bus that is running now (and every route, for the list). */
export const liveBuses = asyncHandler(async (req, res) => {
  const [routes, trips, school] = await Promise.all([
    TransportRoute.find({ schoolId: req.user.schoolId }).sort({ name: 1 }).lean(),
    TransportTrip.find({ schoolId: req.user.schoolId, $or: [{ status: 'ACTIVE' }, { endedAt: { $gte: new Date(Date.now() - 3 * 3600e3) } }] }).sort({ startedAt: -1 }).lean(),
    School.findById(req.user.schoolId).select('location').lean(),
  ]);
  const items = routes.map((r) => liveView(r, trips.find((t) => String(t.routeId) === String(r._id) && t.status === 'ACTIVE') || trips.find((t) => String(t.routeId) === String(r._id)) || null, school));
  res.json({ success: true, data: { items, schoolLocation: validPoint(school?.location) ? school.location : null } });
});

/** Admin / staff: each route's on-time, late and missed trips over the last 7 (or ?days=) days. */
export const punctualityReport = asyncHandler(async (req, res) => {
  const days = Math.min(31, Math.max(1, parseInt(req.query.days, 10) || 7));
  res.json({ success: true, data: { days, items: await punctuality(req.user.schoolId, days) } });
});
