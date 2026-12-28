// Shared helpers for the Transport Logistics module: who manages transport, notifications, audit log, safety checks on GPS points.
import User from '../models/User.js';
import { Notification, TransportRoute } from '../models/ops.models.js';
import { LogisticsAlert, LogisticsAudit, LogisticsSettings, Vehicle } from '../models/logistics.models.js';

export const MANAGERS = ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT', 'TRANSPORT_MANAGER'];
export const LM = ['SCHOOL_ADMIN', 'TRANSPORT_MANAGER'];          // route roles (PRINCIPAL / CORRESPONDENT act as SCHOOL_ADMIN)
export const CREW = ['DRIVER', 'ATTENDANT'];

export const LOGISTICS_DEFAULTS = {
  speedLimitKmh: 50, deviationMeters: 400, expiryAlertDays: 30, serviceAlertDays: 7, fuelAlertPct: 25,
  boarding: { qr: true, rfid: false, nfc: false }, gpsSource: 'PHONE', autoNotifyParentsOnBreakdown: true, transportDeskPhone: '', emergencyContacts: [],
};
export async function logisticsSettings(schoolId) {
  const s = await LogisticsSettings.findOne({ schoolId }).lean();
  return { ...LOGISTICS_DEFAULTS, ...(s || {}), boarding: { ...LOGISTICS_DEFAULTS.boarding, ...(s?.boarding || {}) } };
}

export async function managerIds(schoolId, branchId = null) {
  const users = await User.find({ schoolId, role: { $in: MANAGERS }, isActive: true }).select('_id branchId').lean();
  return users.filter((u) => !branchId || !u.branchId || String(u.branchId) === String(branchId)).map((u) => String(u._id));
}

/** One push + bell notice to the given users. key makes it once-only (same key = skipped). */
export async function notify({ schoolId, branchId, userIds, title, body, key, source = 'LOGISTICS', by = null }) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length || !branchId) return false;
  try {
    await Notification.create({ schoolId, branchId, title, body, audience: 'TARGETED', recipientUserIds: ids, fromDate: new Date(), toDate: new Date(Date.now() + 2 * 864e5),
      source, ...(key ? { reminderKey: `lg:${key}` } : {}), createdBy: by });
    return true;
  } catch (e) { if (e?.code === 11000) return false; throw e; }
}
export const notifyManagers = async (schoolId, branchId, title, body, key, source = 'LOGISTICS') =>
  notify({ schoolId, branchId, userIds: await managerIds(schoolId, branchId), title, body, key, source });

/** Safety alert, once per key. Returns the alert, or null when it already existed. */
export async function raiseAlert(schoolId, branchId, data, { notifyText } = {}) {
  try {
    const alert = await LogisticsAlert.create({ schoolId, branchId, ...data });
    if (notifyText) await notifyManagers(schoolId, branchId, notifyText[0], notifyText[1], `alert:${data.key || alert._id}`, 'LOGISTICS_ALERT');
    return alert;
  } catch (e) { if (e?.code === 11000) return null; throw e; }
}

export async function audit(req, action, entity, entityId, summary = '') {
  try {
    await LogisticsAudit.create({ schoolId: req.user.schoolId, userId: req.user._id, userName: req.user.name, role: req.user.role, action, entity, entityId: entityId ? String(entityId) : '', summary: String(summary).slice(0, 300) });
  } catch { /* the audit log must never block the work */ }
}

// ------------------------------------------------------------------ GPS safety checks (called for every batch of trip points)
const R = 6371000, rad = (d) => (d * Math.PI) / 180;
export function metres(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Shortest distance (m) from p to the segment a–b (flat-earth approximation, fine for a few km). */
function toSegment(p, a, b) {
  const kx = 111320 * Math.cos(rad(p.lat)), ky = 110540;
  const ax = (a.lng - p.lng) * kx, ay = (a.lat - p.lat) * ky, bx = (b.lng - p.lng) * kx, by = (b.lat - p.lat) * ky;
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
export function distanceFromRoute(p, line) {
  if (!line.length) return null;
  if (line.length === 1) return metres(p, line[0]);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, toSegment(p, line[i - 1], line[i]));
  return best;
}
export const routeLine = (route, school) => {
  const pts = (route?.stopPoints || []).filter((x) => Number.isFinite(x?.lat) && Number.isFinite(x?.lng));
  const s = school?.location && Number.isFinite(school.location.lat) ? [school.location] : [];
  return [...pts, ...s];
};

/** Overspeed, route deviation and leaving the school zone. Once per trip per 10 minutes (per type). */
export async function checkTripSafety(trip, route, points, school) {
  if (!points?.length || !route) return [];
  const st = await logisticsSettings(trip.schoolId);
  const out = [];
  const bucket = (p) => Math.floor(new Date(p.at || Date.now()).getTime() / 6e5);
  const label = `${route.name}${route.vehicleNo ? ' · ' + route.vehicleNo : ''}`;
  const fast = points.filter((p) => p.speed != null && p.speed * 3.6 > st.speedLimitKmh).sort((a, b) => b.speed - a.speed)[0];
  if (fast) {
    const kmh = Math.round(fast.speed * 3.6);
    const a = await raiseAlert(trip.schoolId, trip.branchId, { type: 'OVERSPEED', tripId: trip._id, routeId: route._id, vehicleId: route.vehicleId, value: kmh, lat: fast.lat, lng: fast.lng, at: fast.at,
      message: `${label} at ${kmh} km/h (limit ${st.speedLimitKmh} km/h)`, key: `speed:${trip._id}:${bucket(fast)}` }, { notifyText: [`⚠️ Over-speed: ${label}`, `The bus was going ${kmh} km/h (limit ${st.speedLimitKmh}).`] });
    if (a) out.push(a);
  }
  const line = routeLine(route, school);
  if (line.length >= 2 && trip.phase === 'ROUTE') {
    const far = points.map((p) => ({ p, d: distanceFromRoute(p, line) })).filter((x) => x.d != null && x.d > st.deviationMeters).sort((a, b) => b.d - a.d)[0];
    if (far) {
      const a = await raiseAlert(trip.schoolId, trip.branchId, { type: 'ROUTE_DEVIATION', tripId: trip._id, routeId: route._id, vehicleId: route.vehicleId, value: Math.round(far.d), lat: far.p.lat, lng: far.p.lng, at: far.p.at,
        message: `${label} is ${Math.round(far.d)} m away from its route`, key: `dev:${trip._id}:${bucket(far.p)}` }, { notifyText: [`🧭 Route deviation: ${label}`, `The bus is about ${Math.round(far.d)} m off its route.`] });
      if (a) out.push(a);
    }
  }
  if (school?.location && Number.isFinite(school.location.lat) && trip.direction === 'FROM_SCHOOL') {
    const left = points.find((p) => metres(p, school.location) > 250);
    if (left) {
      const a = await raiseAlert(trip.schoolId, trip.branchId, { type: 'GEOFENCE', tripId: trip._id, routeId: route._id, vehicleId: route.vehicleId, lat: left.lat, lng: left.lng, at: left.at,
        message: `${label} left the school campus`, key: `geo:${trip._id}:exit` });
      if (a) out.push(a);
    }
  }
  if (route.vehicleId) await Vehicle.updateOne({ _id: route.vehicleId, schoolId: trip.schoolId }, { $set: { lastLocation: { lat: points.at(-1).lat, lng: points.at(-1).lng, speed: points.at(-1).speed ?? null, at: points.at(-1).at } } }).catch(() => {});
  return out;
}

export const routeOfCrew = (user) => TransportRoute.findOne({ schoolId: user.schoolId, $or: [{ driverUserId: user._id }, { attendantUserId: user._id }] }).lean();
