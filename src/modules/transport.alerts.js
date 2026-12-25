// School bus: riders, settings, activity history, arrival alerts with the parent's OK, repeat reminders and pickup / drop.
//  - "Bus arriving" goes to the parents of the students at a stop when the bus is about N minutes away (Transport settings, default 10).
//  - Until a parent taps OK it is repeated every M minutes (default 2, at most maxReminders times).
//  - When the bus reaches the stop without an OK, parents are told the bus has arrived and the alert is marked Expired.
//  - The driver marks each student Picked up / Dropped / Missed; parents are told (if switched on).
import { Parent, Student } from '../models/academic.models.js';
import { Notification, TransportEvent, TransportRoute, TransportTrip, TripStudent } from '../models/ops.models.js';
import School from '../models/School.js';
import { etaTo, sequenceOf } from '../utils/busEta.js';

export const DEFAULT_SETTINGS = { alertMinutes: 10, repeatMinutes: 2, maxReminders: 10, gpsIntervalSec: 5, notifyPickup: true, collectLocation: true };
export const timeText = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

export async function settingsOf(schoolId) {
  const s = await School.findById(schoolId).select('transportSettings').lean();
  const t = { ...DEFAULT_SETTINGS };
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (s?.transportSettings?.[k] !== undefined && s.transportSettings[k] !== null) t[k] = s.transportSettings[k];
  return t;
}

/** Students who really use the bus on a route (route set, active, transport not switched off / suspended), with their parents' logins. */
export async function routeRiders(schoolId, routeId) {
  const students = await Student.find({ schoolId, transportRouteId: routeId, status: 'ACTIVE', transportRequired: { $ne: false }, transportStatus: { $ne: 'SUSPENDED' } })
    .select('name parentIds userId transportStop transportDropStop classId branchId admissionNo').lean();
  const parents = await Parent.find({ schoolId, _id: { $in: students.flatMap((s) => s.parentIds || []) }, userId: { $ne: null } }).select('_id userId').lean();
  const byParent = new Map(parents.map((p) => [String(p._id), p.userId]));
  return students.map((s) => ({ ...s, users: [...new Set([...(s.parentIds || []).map((id) => byParent.get(String(id))), s.userId].filter(Boolean).map(String))] }));
}

export async function logEvent(trip, type, extra = {}) {
  try {
    await TransportEvent.create({ schoolId: trip.schoolId, branchId: trip.branchId, tripId: trip._id, routeId: trip.routeId, type, at: extra.at || new Date(),
      studentId: extra.studentId, userId: extra.userId, status: extra.status, note: extra.note });
  } catch { /* history must never break a trip */ }
}

export async function notifyUsers(trip, users, title, body, key, source = 'TRANSPORT') {
  const ids = [...new Set((users || []).filter(Boolean).map(String))];
  if (!ids.length) return false;
  try {
    await Notification.create({ schoolId: trip.schoolId, branchId: trip.branchId, title, body, audience: 'TARGETED', recipientUserIds: ids,
      fromDate: new Date(), toDate: new Date(Date.now() + 864e5), source, reminderKey: `bus:${trip._id}:${key}`, createdBy: trip.driverUserId });
    return true;
  } catch (e) { if (e?.code === 11000) return false; throw e; }
}

const routeLabel = (route) => `${route.name}${route.vehicleNo ? ' · ' + route.vehicleNo : ''}`;
const kidNames = (rows) => [...new Set(rows.map((r) => r.studentName).filter(Boolean))].join(' & ');

/** Groups trip students by parent login, so a parent with two children at the same stop gets one message. */
function byParent(rows) {
  const m = new Map();
  for (const r of rows) for (const u of r.parentUserIds || []) { const k = `${u}|${String(r.stopName).toLowerCase()}`; if (!m.has(k)) m.set(k, { user: String(u), stop: r.stopName, rows: [] }); m.get(k).rows.push(r); }
  return [...m.values()];
}

/** First "bus arriving" alert for the students at one stop. */
export async function sendArrival(trip, route, rows, eta) {
  if (!rows.length) return 0;
  const at = new Date(Date.now() + eta.minutes * 60000);
  for (const g of byParent(rows)) {
    await notifyUsers(trip, [g.user], '🚌 School Bus Arriving Soon!',
      `${kidNames(g.rows)}'s bus (${routeLabel(route)}) is expected at ${g.stop} in about ${eta.minutes} min (around ${timeText(at)}). Please be ready for pickup. Open the app and tap OK.`,
      `ack:${g.user}:${g.stop}:0`);
  }
  const now = new Date();
  await TripStudent.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status: 'NOTIFIED', ackStatus: 'PENDING', notifiedAt: now, lastAlertAt: now, etaAtNotice: eta.minutes, reminders: 0 } });
  for (const r of rows) await logEvent(trip, 'ARRIVAL_NOTIFICATION_SENT', { studentId: r.studentId, note: `${r.stopName} · about ${eta.minutes} min` });
  return rows.length;
}

/** Repeat the alert (every repeatMinutes) to parents who have not tapped OK. trip = one trip, or all running trips. */
export async function sendReminders(now = new Date(), onlyTrip = null) {
  const settings = new Map();
  const q = { ackStatus: 'PENDING', status: 'NOTIFIED' };
  if (onlyTrip) q.tripId = onlyTrip._id;
  const due = await TripStudent.find(q).lean();
  if (!due.length) return 0;
  const tripIds = [...new Set(due.map((r) => String(r.tripId)))];
  const trips = await TransportTrip.find({ _id: { $in: tripIds }, status: 'ACTIVE' }).select('-path').lean();
  let sent = 0;
  for (const trip of trips) {
    if (!settings.has(String(trip.schoolId))) settings.set(String(trip.schoolId), await settingsOf(trip.schoolId));
    const st = settings.get(String(trip.schoolId));
    const gap = Math.max(1, +st.repeatMinutes || 2) * 60000 - 10000;   // a little early: the job runs once a minute
    const rows = due.filter((r) => String(r.tripId) === String(trip._id) && (r.reminders || 0) < (st.maxReminders || 10) && (!r.lastAlertAt || now - new Date(r.lastAlertAt) >= gap));
    if (!rows.length) continue;
    const route = await TransportRoute.findById(trip.routeId).lean();
    const seq = sequenceOf(route, trip.direction);
    for (const g of byParent(rows)) {
      const i = seq.findIndex((s) => same(s.name, g.stop));
      const eta = i >= 0 && trip.last?.lat != null ? etaTo(seq, trip.nextStopIndex, trip.last, i, trip.speedKmh) : null;
      const n = Math.max(...g.rows.map((r) => (r.reminders || 0) + 1));
      // keep only the latest reminder in the parent's notification list
      const esc = String(g.stop).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await Notification.deleteMany({ schoolId: trip.schoolId, reminderKey: { $regex: `^bus:${trip._id}:ack:${g.user}:${esc}:` } }).catch(() => {});
      if (await notifyUsers(trip, [g.user], `⏰ Reminder ${n}: School bus arriving`,
        `${kidNames(g.rows)}'s bus (${routeLabel(route)}) ${eta ? `is about ${eta.minutes} min from ${g.stop}` : `is near ${g.stop}`}. Please be ready and tap OK in the app.`, `ack:${g.user}:${g.stop}:${n}`)) sent++;
    }
    for (const r of rows) {
      await TripStudent.updateOne({ _id: r._id, ackStatus: 'PENDING' }, { $inc: { reminders: 1 }, $set: { lastAlertAt: now } });
      await logEvent(trip, 'REMINDER_NOTIFICATION_SENT', { studentId: r.studentId, note: `Reminder ${(r.reminders || 0) + 1}` });
    }
  }
  return sent;
}

/** The bus reached a stop: students there are "Bus arrived"; parents who did not tap OK are told and the alert expires. */
export async function markArrived(trip, route, stopNames, at = new Date()) {
  if (!stopNames.length) return;
  const rows = await TripStudent.find({ tripId: trip._id, status: { $in: ['WAITING', 'NOTIFIED', 'ACKNOWLEDGED'] } }).lean();
  const here = rows.filter((r) => stopNames.some((s) => same(s, r.stopName)));
  if (!here.length) return;
  const unacked = here.filter((r) => r.ackStatus !== 'ACKNOWLEDGED');
  for (const g of byParent(unacked)) {
    await notifyUsers(trip, [g.user], `🚏 Bus has arrived at ${g.stop}`,
      `${kidNames(g.rows)}'s bus (${routeLabel(route)}) has reached ${g.stop} at ${timeText(at)}. Please come to the stop now.`, `arrived:${g.user}:${g.stop}`);
  }
  for (const r of here) {
    await TripStudent.updateOne({ _id: r._id }, { $set: { status: 'ARRIVED', arrivedAt: at, ...(r.ackStatus === 'PENDING' ? { ackStatus: 'EXPIRED' } : {}) } });
  }
  for (const s of [...new Set(here.map((r) => r.stopName))]) await logEvent(trip, 'BUS_ARRIVED', { note: s, at });
}

/** Parent taps OK: every pending alert for their children on running trips is acknowledged. */
export async function acknowledge(user, studentIds) {
  const rows = await TripStudent.find({ studentId: { $in: studentIds }, ackStatus: 'PENDING' }).lean();
  if (!rows.length) return 0;
  const now = new Date();
  const trips = await TransportTrip.find({ _id: { $in: [...new Set(rows.map((r) => String(r.tripId)))] } }).select('schoolId branchId routeId driverUserId').lean();
  for (const r of rows) {
    await TripStudent.updateOne({ _id: r._id, ackStatus: 'PENDING' }, { $set: { ackStatus: 'ACKNOWLEDGED', ackAt: now, ackBy: user._id, ...(r.status === 'NOTIFIED' ? { status: 'ACKNOWLEDGED' } : {}) } });
    const trip = trips.find((t) => String(t._id) === String(r.tripId));
    if (trip) await logEvent(trip, 'PARENT_ACKNOWLEDGED', { studentId: r.studentId, userId: user._id, status: 'ACKNOWLEDGED' });
  }
  return rows.length;
}

/** Driver marks a student. action: PICKED_UP | DROPPED | MISSED | UNDO */
export async function markStudent(trip, route, row, action, user) {
  const now = new Date();
  const st = await settingsOf(trip.schoolId);
  if (action === 'UNDO') {
    await TripStudent.updateOne({ _id: row._id }, { $set: { status: row.arrivedAt ? 'ARRIVED' : row.ackStatus === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : row.notifiedAt ? 'NOTIFIED' : 'WAITING',
      ackStatus: row.ackStatus === 'PICKUP_COMPLETED' ? (row.ackAt ? 'ACKNOWLEDGED' : 'NONE') : row.ackStatus }, $unset: { pickedAt: 1, missedAt: 1 } });
    await logEvent(trip, 'STUDENT_STATUS_UNDONE', { studentId: row.studentId, userId: user._id });
    return;
  }
  const set = action === 'MISSED' ? { status: 'MISSED', missedAt: now, ...(row.ackStatus === 'PENDING' ? { ackStatus: 'EXPIRED' } : {}) }
    : { status: action, pickedAt: now, ackStatus: 'PICKUP_COMPLETED' };
  await TripStudent.updateOne({ _id: row._id }, { $set: { ...set, markedBy: user._id } });
  await logEvent(trip, { PICKED_UP: 'STUDENT_PICKED_UP', DROPPED: 'STUDENT_DROPPED', MISSED: 'PICKUP_MISSED' }[action], { studentId: row.studentId, userId: user._id, note: row.stopName });
  if (!st.notifyPickup) return;
  const text = action === 'PICKED_UP' ? [`✅ ${row.studentName} is on the bus`, `${row.studentName} was picked up at ${row.stopName} at ${timeText(now)} (${routeLabel(route)}).`]
    : action === 'DROPPED' ? [`🏠 ${row.studentName} was dropped`, `${row.studentName} was dropped at ${row.stopName} at ${timeText(now)} (${routeLabel(route)}).`]
      : [`Bus could not pick up ${row.studentName}`, `The bus (${routeLabel(route)}) left ${row.stopName} at ${timeText(now)} without ${row.studentName}. Please contact the school if this is a mistake.`];
  await notifyUsers(trip, row.parentUserIds, text[0], text[1], `${action.toLowerCase()}:${row.studentId}`);
}
