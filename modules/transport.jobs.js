// School bus: start-time checks (runs every minute with the other jobs in app.js → runDueJobs).
//   5 min after the route's start time, no trip  → push to the driver "Start your trip".
//  10 min late, still no trip                    → second push to the driver + alert to the school admins.
//  60 min late                                   → the trip is counted as missed (punctuality report).
// Also ends trips the driver forgot to end: evening trip 10 min after the last stop, any trip after 3 hours.
// Nothing is sent on days the route does not run (Mon–Sat by default) or on school holidays (Events → Holiday).
import { Event, Notification, TransportCheck, TransportRoute, TransportTrip, TripStudent } from '../models/ops.models.js';
import { logEvent, sendReminders } from './transport.alerts.js';
import User from '../models/User.js';

export const REMIND_1_MIN = 5, REMIND_2_MIN = 10, MISSED_MIN = 60, AUTO_END_AFTER_LAST_STOP_MIN = 10, MAX_TRIP_HOURS = 3;
const DIR_WORD = { TO_SCHOOL: 'morning', FROM_SCHOOL: 'evening' };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** India date / weekday / time for a moment. */
export function istParts(at = new Date()) {
  const d = new Date(at.getTime() + 330 * 60000);
  return { date: d.toISOString().slice(0, 10), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
export const runsOn = (runDays, dow) => runDays === 'EVERY_DAY' ? true : runDays === 'MON_FRI' ? dow >= 1 && dow <= 5 : dow >= 1 && dow <= 6;
export const validTime = (t) => HHMM.test(String(t || ''));
/** The route's start time for a direction on a date (India time), or null. */
export function scheduledFor(route, direction, date) {
  const t = direction === 'TO_SCHOOL' ? route.morningStart : route.eveningStart;
  return validTime(t) ? new Date(`${date}T${t}:00+05:30`) : null;
}
export const timeText = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/**
 * A trip that is starting now: the route's start time it belongs to (today, same direction, within -90 / +180 min).
 * Returns { scheduledAt, lateMin, date } or null.
 */
export function matchSchedule(route, direction, startedAt = new Date()) {
  startedAt = new Date(startedAt);
  const { date, dow } = istParts(startedAt);
  if (!runsOn(route.runDays || 'MON_SAT', dow)) return null;
  const at = scheduledFor(route, direction, date);
  if (!at) return null;
  const diff = (startedAt - at) / 60000;
  if (diff < -90 || diff > 180) return null;
  return { scheduledAt: at, lateMin: Math.max(0, Math.round(diff)), date };
}

/** Called by startTrip: links the trip to today's check (for the report) and stops further reminders. */
export async function recordTripStart(route, trip) {
  const m = matchSchedule(route, trip.direction, trip.startedAt);
  if (!m) return null;
  await TransportCheck.updateOne({ schoolId: route.schoolId, routeId: route._id, date: m.date, direction: trip.direction },
    { $set: { tripId: trip._id, startedAt: trip.startedAt, lateMin: m.lateMin, missed: false },
      $setOnInsert: { branchId: route.branchId, scheduledAt: m.scheduledAt, driverUserId: route.driverUserId } }, { upsert: true });
  return m;
}

async function notify(route, users, title, body, source, key) {
  const ids = [...new Set((users || []).filter(Boolean).map(String))];
  if (!ids.length) return false;
  try {
    await Notification.create({ schoolId: route.schoolId, branchId: route.branchId, title, body, audience: 'TARGETED', recipientUserIds: ids,
      fromDate: new Date(), toDate: new Date(Date.now() + 864e5), source, reminderKey: key });
    return true;
  } catch (e) { if (e?.code === 11000) return false; throw e; }   // same reminder already made (another run)
}

async function schoolAdmins(schoolId, branchId) {
  const users = await User.find({ schoolId, isActive: { $ne: false }, $or: [{ role: { $in: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] } }, { permissionRole: 'SCHOOL_ADMIN' }] }).select('_id branchId').lean();
  return users.filter((u) => !u.branchId || !branchId || String(u.branchId) === String(branchId)).map((u) => u._id);
}

async function holidaySchools(schoolIds, date) {
  if (!schoolIds.length) return new Set();
  const dayStart = new Date(`${date}T00:00:00+05:30`), dayEnd = new Date(`${date}T23:59:59+05:30`);
  const rows = await Event.find({ schoolId: { $in: schoolIds }, type: 'HOLIDAY', date: { $lte: dayEnd },
    $or: [{ endDate: { $gte: dayStart } }, { endDate: null, date: { $gte: dayStart } }, { endDate: { $exists: false }, date: { $gte: dayStart } }] }).select('schoolId').lean();
  return new Set(rows.map((r) => String(r.schoolId)));
}

export async function checkBusTrips(now = new Date()) {
  const out = { driverReminders: 0, adminAlerts: 0, missed: 0, autoEnded: 0 };
  const { date, dow } = istParts(now);
  const routes = await TransportRoute.find({ driverUserId: { $ne: null }, status: { $ne: 'INACTIVE' }, $or: [{ morningStart: HHMM }, { eveningStart: HHMM }] })
    .select('schoolId branchId name vehicleNo driverName driverPhone driverUserId morningStart eveningStart runDays').lean();
  const holidays = await holidaySchools([...new Set(routes.map((r) => String(r.schoolId)))], date);

  for (const route of routes) {
    if (!runsOn(route.runDays || 'MON_SAT', dow) || holidays.has(String(route.schoolId))) continue;
    for (const direction of ['TO_SCHOOL', 'FROM_SCHOOL']) {
      const at = scheduledFor(route, direction, date);
      if (!at) continue;
      const late = (now - at) / 60000;
      if (late < REMIND_1_MIN || late > 180) continue;
      const word = DIR_WORD[direction];
      const trip = await TransportTrip.findOne({ schoolId: route.schoolId, routeId: route._id, direction,
        startedAt: { $gte: new Date(at.getTime() - 90 * 60000), $lte: now } }).select('_id startedAt').lean();
      const key = { schoolId: route.schoolId, routeId: route._id, date, direction };
      let check = await TransportCheck.findOneAndUpdate(key, { $setOnInsert: { branchId: route.branchId, scheduledAt: at, driverUserId: route.driverUserId } }, { upsert: true, new: true }).lean();
      if (trip) {
        if (!check.tripId) await TransportCheck.updateOne(key, { $set: { tripId: trip._id, startedAt: trip.startedAt, lateMin: Math.max(0, Math.round((new Date(trip.startedAt) - at) / 60000)), missed: false } });
        continue;
      }
      // reminders to the driver (claimed first, so two runs never send the same one)
      const tag = `busdue:${route._id}:${date}:${direction}`;
      if (late >= REMIND_1_MIN && (check.driverReminders || 0) < 1 && await TransportCheck.findOneAndUpdate({ ...key, driverReminders: { $nin: [1, 2] } }, { $set: { driverReminders: 1 } })) {
        if (await notify(route, [route.driverUserId], `🚌 Start your ${word} trip – ${route.name}`,
          `The ${word} trip was due at ${timeText(at)}. Tap to open Bus trip and press Start trip, so parents can track the bus.`, 'TRANSPORT_DRIVER', `${tag}:1`)) out.driverReminders++;
      }
      if (late >= REMIND_2_MIN && (check.driverReminders || 0) < 2 && await TransportCheck.findOneAndUpdate({ ...key, driverReminders: { $ne: 2 } }, { $set: { driverReminders: 2 } })) {
        if (await notify(route, [route.driverUserId], `⚠️ ${route.name}: trip not started`,
          `Your ${word} trip was due at ${timeText(at)} (${Math.round(late)} min ago). Please press Start trip now. The school office has been told.`, 'TRANSPORT_DRIVER', `${tag}:2`)) out.driverReminders++;
      }
      if (late >= REMIND_2_MIN && !check.adminAlertAt && await TransportCheck.findOneAndUpdate({ ...key, adminAlertAt: null }, { $set: { adminAlertAt: now } })) {
        const driver = route.driverName || 'the driver';
        if (await notify(route, await schoolAdmins(route.schoolId, route.branchId), `Bus trip not started – ${route.name}`,
          `The ${word} trip${route.vehicleNo ? ' of ' + route.vehicleNo : ''} was due at ${timeText(at)} but ${driver} has not started it.${route.driverPhone ? ' Driver phone: ' + route.driverPhone + '.' : ''} Open Live buses for details.`,
          'TRANSPORT_ALERT', `${tag}:admin`)) out.adminAlerts++;
      }
      if (late >= MISSED_MIN && !check.missed) { await TransportCheck.updateOne(key, { $set: { missed: true } }); out.missed++; }
    }
  }

  // Trips the driver forgot to end
  const tooOld = new Date(now.getTime() - MAX_TRIP_HOURS * 3600e3), lastStopDone = new Date(now.getTime() - AUTO_END_AFTER_LAST_STOP_MIN * 60000);
  const toEnd = [
    ...(await TransportTrip.find({ status: 'ACTIVE', direction: 'FROM_SCHOOL', allStopsPassedAt: { $ne: null, $lte: lastStopDone } }).select('_id schoolId branchId routeId direction').lean()).map((t) => [t, 'AUTO_LAST_STOP']),
    ...(await TransportTrip.find({ status: 'ACTIVE', startedAt: { $lte: tooOld } }).select('_id schoolId branchId routeId direction').lean()).map((t) => [t, 'AUTO_TIMEOUT']),
  ];
  const done = new Set();
  for (const [t, reason] of toEnd) {
    if (done.has(String(t._id))) continue;
    done.add(String(t._id));
    const r = await TransportTrip.updateOne({ _id: t._id, status: 'ACTIVE' }, { $set: { status: 'ENDED', phase: 'COMPLETED', endedAt: now, endReason: reason } });
    if (!r.modifiedCount) continue;
    if (t.direction === 'TO_SCHOOL') await TripStudent.updateMany({ tripId: t._id, status: { $in: ['WAITING', 'NOTIFIED', 'ACKNOWLEDGED', 'ARRIVED'] } }, { $set: { status: 'MISSED', missedAt: now } });
    await TripStudent.updateMany({ tripId: t._id, ackStatus: 'PENDING' }, { $set: { ackStatus: 'EXPIRED' } });
    await logEvent(t, 'TRIP_COMPLETED', { at: now, note: reason === 'AUTO_LAST_STOP' ? 'ended by itself 10 min after the last stop' : `ended by itself after ${MAX_TRIP_HOURS} hours` });
    out.autoEnded++;
  }
  // "bus arriving" repeats for parents who have not tapped OK
  out.ackReminders = await sendReminders(now).catch(() => 0);
  return out;
}

/** Today's start-time status of a route's trip that has not started (for Track bus / Live buses), or null. */
export function dueStatus(route, now = new Date()) {
  const { date, dow } = istParts(now);
  if (!runsOn(route.runDays || 'MON_SAT', dow)) return null;
  let best = null;
  for (const direction of ['TO_SCHOOL', 'FROM_SCHOOL']) {
    const at = scheduledFor(route, direction, date);
    if (!at) continue;
    const late = (now - at) / 60000;
    if (late >= -60 && late <= 120 && (!best || Math.abs(late) < Math.abs(best.lateMin))) best = { direction, scheduledAt: at, lateMin: Math.round(late) };
  }
  return best;
}

/** Punctuality of each route over the last N days (from the daily checks). */
export async function punctuality(schoolId, days = 7) {
  const from = istParts(new Date(Date.now() - (days - 1) * 864e5)).date;
  const [routes, checks] = await Promise.all([
    TransportRoute.find({ schoolId }).select('name vehicleNo driverName morningStart eveningStart').sort({ name: 1 }).lean(),
    TransportCheck.find({ schoolId, date: { $gte: from } }).lean(),
  ]);
  return routes.map((r) => {
    const mine = checks.filter((c) => String(c.routeId) === String(r._id));
    const started = mine.filter((c) => c.tripId);
    const late = started.filter((c) => (c.lateMin || 0) > REMIND_1_MIN);
    return { routeId: r._id, routeName: r.name, vehicleNo: r.vehicleNo || '', driverName: r.driverName || '', morningStart: r.morningStart || '', eveningStart: r.eveningStart || '',
      trips: mine.length, onTime: started.length - late.length, late: late.length, missed: mine.filter((c) => !c.tripId && c.missed).length,
      reminders: mine.reduce((n, c) => n + (c.driverReminders || 0), 0),
      avgLateMin: started.length ? Math.round(started.reduce((n, c) => n + (c.lateMin || 0), 0) / started.length) : null,
      recent: mine.sort((a, b) => (b.date + b.direction).localeCompare(a.date + a.direction)).slice(0, 14)
        .map((c) => ({ date: c.date, direction: c.direction, scheduledAt: c.scheduledAt, startedAt: c.startedAt || null, lateMin: c.lateMin ?? null, missed: !c.tripId && !!c.missed, reminders: c.driverReminders || 0 })) };
  });
}
