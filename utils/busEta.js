// Bus live tracking maths: distance, GPS clean-up, stop progress and ETA. No database access here (easy to test).

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
/** Straight-line distance in metres. */
export function distanceM(a, b) {
  if (!a || !b) return Infinity;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const validPoint = (p) => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lng) && Math.abs(+p.lat) <= 90 && Math.abs(+p.lng) <= 180 && !(+p.lat === 0 && +p.lng === 0);

export const ACCURACY_MAX_M = 60;      // weaker fixes (inside buildings, first seconds) are ignored
export const JUMP_MAX_KMH = 130;       // a fix that would mean faster than this is a GPS jump
export const STOP_RADIUS_M = 80;       // bus is "at" a stop within this distance
export const SCHOOL_RADIUS_M = 150;    // bus has reached school within this distance
export const ROAD_FACTOR = 1.3;        // roads are longer than a straight line
export const DWELL_MIN = 0.5;          // minutes spent at each stop on the way
export const ALERT_ETA_MIN = 5, ALERT_DIST_M = 1000;

/**
 * Keep only good GPS points: accurate enough, newer than the last one, and not a jump.
 * Returns the points to use, oldest first.
 */
export function cleanPoints(points, last) {
  const out = [];
  let prev = last && last.at ? { ...last, at: new Date(last.at) } : null;
  for (const raw of [...points].sort((a, b) => new Date(a.at || a.time || 0) - new Date(b.at || b.time || 0))) {
    if (!validPoint(raw)) continue;
    const p = { lat: +raw.lat, lng: +raw.lng, accuracy: raw.accuracy == null ? null : +raw.accuracy, speed: raw.speed == null ? null : +raw.speed,
      heading: raw.heading == null ? null : +raw.heading, at: new Date(raw.at || raw.time || Date.now()) };
    if (Number.isNaN(p.at.getTime()) || p.at.getTime() > Date.now() + 120000) p.at = new Date();
    if (p.accuracy != null && p.accuracy > ACCURACY_MAX_M) continue;
    if (prev) {
      const dt = (p.at - prev.at) / 1000;
      if (dt <= 0) continue;
      const kmh = (distanceM(prev, p) / dt) * 3.6;
      if (kmh > JUMP_MAX_KMH) continue;
      if (p.speed == null || p.speed < 0) p.speed = kmh / 3.6;   // phone gave no speed: work it out
    }
    out.push(p); prev = p;
  }
  return out;
}

/** Smoothed speed (km/h) for the ETA: recent GPS speed, kept between 12 and 45 km/h so stops and traffic do not swing it wildly. */
export function smoothSpeed(prevKmh, points) {
  let v = prevKmh || 20;
  for (const p of points) {
    if (p.speed == null) continue;
    const kmh = p.speed * 3.6;
    v = 0.25 * kmh + 0.75 * v;
  }
  return Math.min(45, Math.max(12, v));
}

/** Stops with a map place, in the order the bus drives them (evening trips go the other way). */
export function sequenceOf(route, direction) {
  const byName = new Map((route.stopPoints || []).filter(validPoint).map((p) => [String(p.name).trim().toLowerCase(), p]));
  const names = (route.stops || []).map((n) => String(n).trim()).filter(Boolean);
  const seq = names.map((n) => byName.get(n.toLowerCase()) && { name: n, lat: byName.get(n.toLowerCase()).lat, lng: byName.get(n.toLowerCase()).lng }).filter(Boolean);
  return direction === 'FROM_SCHOOL' ? seq.reverse() : seq;
}

/**
 * Move the trip forward: a stop counts as passed when the bus comes within 80 m of it (or of any later stop,
 * so a skipped stop does not hold the ETA back). Returns the new next-stop index and the names just passed.
 */
export function advance(seq, nextIndex, points) {
  let next = nextIndex || 0;
  const passed = [];
  for (const p of points) {
    for (let i = next; i < seq.length; i++) {
      if (distanceM(p, seq[i]) <= STOP_RADIUS_M) { for (let j = next; j <= i; j++) passed.push(seq[j].name); next = i + 1; break; }
    }
  }
  return { nextIndex: next, passed };
}

/**
 * Road distance (m) and minutes from the bus to stop `targetIndex`, going through the stops still ahead.
 * null when that stop is already passed.
 */
export function etaTo(seq, nextIndex, bus, targetIndex, speedKmh) {
  if (targetIndex < nextIndex || !bus) return null;
  let d = distanceM(bus, seq[nextIndex]);
  for (let i = nextIndex; i < targetIndex; i++) d += distanceM(seq[i], seq[i + 1]);
  const road = d * ROAD_FACTOR;
  const minutes = (road / 1000 / (speedKmh || 20)) * 60 + DWELL_MIN * (targetIndex - nextIndex);
  return { meters: Math.round(road), minutes: Math.max(1, Math.round(minutes)) };
}

/** ETA to the school gate (after the last stop on a morning trip). */
export function etaToPoint(seq, nextIndex, bus, point, speedKmh) {
  if (!bus || !validPoint(point)) return null;
  let d = 0, from = bus;
  for (let i = nextIndex; i < seq.length; i++) { d += distanceM(from, seq[i]); from = seq[i]; }
  d += distanceM(from, point);
  const road = d * ROAD_FACTOR;
  return { meters: Math.round(road), minutes: Math.max(1, Math.round((road / 1000 / (speedKmh || 20)) * 60 + DWELL_MIN * Math.max(0, seq.length - nextIndex))) };
}
