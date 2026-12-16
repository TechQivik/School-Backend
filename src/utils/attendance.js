import HttpError from './httpError.js';

// Every person has two sessions a day: forenoon and afternoon, each PRESENT or ABSENT.
//   both PRESENT -> status PRESENT      both ABSENT -> status ABSENT      one of each -> status PARTIAL
// (Older records may still carry LATE / HALF_DAY / LEAVE; they are read as below so nothing breaks.)
const SESSION = ['PRESENT', 'ABSENT'];

/** { fn, an } booleans (true = present) for a saved record, old or new. */
export function sessionsOf(rec = {}) {
  if (rec.forenoon && rec.afternoon) return { fn: rec.forenoon === 'PRESENT', an: rec.afternoon === 'PRESENT' };
  switch (rec.status) {
    case 'PRESENT': case 'LATE': return { fn: true, an: true };
    case 'HALF_DAY': return { fn: true, an: false };
    default: return { fn: false, an: false };            // ABSENT, LEAVE, unknown
  }
}
export const statusOf = ({ fn, an }) => (fn && an ? 'PRESENT' : !fn && !an ? 'ABSENT' : 'PARTIAL');

/** Validates one incoming record and returns the document to store. */
export function normalizeRecord(r) {
  if (!r || !r.personId) throw new HttpError(400, 'Every attendance record needs a personId.');
  let forenoon = r.forenoon, afternoon = r.afternoon;
  if (forenoon === undefined && afternoon === undefined) {
    if (!SESSION.includes(r.status)) throw new HttpError(400, 'Attendance must be PRESENT or ABSENT (or set forenoon and afternoon separately).');
    forenoon = afternoon = r.status;
  }
  if (!SESSION.includes(forenoon) || !SESSION.includes(afternoon)) throw new HttpError(400, 'Forenoon and afternoon must each be PRESENT or ABSENT.');
  const status = statusOf({ fn: forenoon === 'PRESENT', an: afternoon === 'PRESENT' });
  return { personId: r.personId, forenoon, afternoon, status, ...(r.remark ? { remark: String(r.remark).slice(0, 200) } : {}) };
}

// ---- MongoDB expressions for "$records" after $unwind (used by dashboards / reports)
const fnPresent = { $or: [{ $eq: ['$records.forenoon', 'PRESENT'] }, { $and: [{ $eq: [{ $ifNull: ['$records.forenoon', null] }, null] }, { $in: ['$records.status', ['PRESENT', 'LATE', 'HALF_DAY']] }] }] };
const anPresent = { $or: [{ $eq: ['$records.afternoon', 'PRESENT'] }, { $and: [{ $eq: [{ $ifNull: ['$records.afternoon', null] }, null] }, { $in: ['$records.status', ['PRESENT', 'LATE']] }] }] };
export const SESSIONS_PRESENT = { $add: [{ $cond: [fnPresent, 1, 0] }, { $cond: [anPresent, 1, 0] }] };
/** $group stage fields: n = people marked, sessions = present sessions, full = both present, none = both absent */
export const groupTotals = (id) => ({ $group: { _id: id, n: { $sum: 1 }, sessions: { $sum: SESSIONS_PRESENT }, full: { $sum: { $cond: [{ $eq: [SESSIONS_PRESENT, 2] }, 1, 0] } }, none: { $sum: { $cond: [{ $eq: [SESSIONS_PRESENT, 0] }, 1, 0] } } } });
/** present sessions / all sessions as a percentage (null when nothing is marked) */
export const sessionPct = (g) => (g && g.n ? +((g.sessions / (2 * g.n)) * 100).toFixed(1) : null);
