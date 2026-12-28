import { whatsappNotice } from './whatsapp.js';
// Phone notifications through Firebase Cloud Messaging (HTTP v1 API).
//
// Needs three Cloudflare secrets from the Firebase service-account key file:
//   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
// Without them nothing is sent and everything else keeps working.
//
// How it works: every Notification record (notices, homework, meetings, leave decisions, fee reminders,
// payment updates, results) is pushed to the right phones ONCE, when it becomes active:
//   - straight after the request that created it (see pushAfterChanges in app.js), and
//   - every minute by the Cloudflare cron (worker.js), for timetable reminders and scheduled notices.
// Scheduled notices are not pushed at night (21:00 – 07:00 India time); they go out at 7 AM.
import DeviceToken from '../models/DeviceToken.js';
import User from '../models/User.js';
import { Notification } from '../models/ops.models.js';
import { Parent, Student } from '../models/academic.models.js';
import { envValue } from '../ai/provider.js';

const cfg = (k) => envValue(k) || process.env?.[k] || '';
/**
 * The Firebase service-account values. Easiest: one secret FIREBASE_SERVICE_ACCOUNT holding the whole JSON key file.
 * Or three secrets FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY (the key may also be the whole file).
 */
function account() {
  let file = {};
  for (const k of ['FIREBASE_SERVICE_ACCOUNT', 'FIREBASE_PRIVATE_KEY']) {
    const v = cfg(k).trim();
    if (v.startsWith('{')) { try { file = JSON.parse(v); break; } catch { /* not JSON */ } }
  }
  const key = file.private_key || cfg('FIREBASE_PRIVATE_KEY');
  return { projectId: file.project_id || cfg('FIREBASE_PROJECT_ID'), email: file.client_email || cfg('FIREBASE_CLIENT_EMAIL'), key: key.trim().startsWith('{') ? '' : key };
}
export const pushConfigured = () => { const a = account(); return !!(a.projectId && a.email && a.key); };

/** The key's base64 body, whatever way it was pasted: with "\n" written out or real line breaks, quotes, a trailing comma … */
function keyBytes(raw) {
  const text = String(raw).replace(/\\r/g, '').replace(/\\n/g, '\n');
  if (/BEGIN RSA PRIVATE KEY/.test(text)) throw new Error('FIREBASE_PRIVATE_KEY is in an old format. Use the key from Firebase → Project settings → Service accounts → Generate new private key.');
  const m = text.match(/-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/);
  if (!m) throw new Error('FIREBASE_PRIVATE_KEY is incomplete: it must contain both -----BEGIN PRIVATE KEY----- and -----END PRIVATE KEY-----. Paste it again (or use FIREBASE_SERVICE_ACCOUNT with the whole file).');
  const body = m[1].replace(/[^A-Za-z0-9+/=]/g, '');
  if (body.length < 1000) throw new Error('FIREBASE_PRIVATE_KEY looks cut short. Copy the whole key again.');
  return Buffer.from(body, 'base64');
}

// ---------- Google access token (signed with the service-account key; cached for ~55 minutes)
let cached = null;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

let signingIn = null;
async function accessToken() {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  // several notices at once share one sign-in
  if (!signingIn) signingIn = signIn().finally(() => { signingIn = null; });
  return signingIn;
}

async function signIn() {
  const acc = account();
  let key;
  try {
    key = await crypto.subtle.importKey('pkcs8', keyBytes(acc.key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  } catch (e) {
    throw new Error(/FIREBASE_PRIVATE_KEY/.test(e.message) ? e.message : 'FIREBASE_PRIVATE_KEY could not be read. Copy it again from the key file (or use FIREBASE_SERVICE_ACCOUNT with the whole file).');
  }
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: acc.email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const sig = b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claim}`)));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${head}.${claim}.${sig}`,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`Firebase sign-in failed: ${d.error_description || d.error || r.status}. Check FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.`);
  cached = { token: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 };
  return cached.token;
}

// Sheet 24 Dec (mobile #12): a branded notification instead of a plain grey one — the app's "School notices" channel
// (pop-up + sound), the school-blue accent, the app's notification icon, a category mark in the title, and long text that expands.
const STYLE = {
  HOMEWORK: ['📚', '#2563EB'], FEE_DUE: ['💳', '#D97706'], FEE_INVOICE: ['💳', '#D97706'], FEE_PAYMENT: ['💳', '#059669'],
  RESULTS: ['🏆', '#7C3AED'], MARKS: ['🏆', '#7C3AED'], LEAVE_DECISION: ['📝', '#0EA5E9'], LEAVE_REQUEST: ['📝', '#0EA5E9'], MEETING: ['📅', '#0891B2'],
  CHAT: ['💬', '#16A34A'], TIMETABLE_REMINDER: ['⏰', '#2563EB'], EXTRA_SESSION_REMINDER: ['⏰', '#2563EB'], GATE_PASS_DECISION: ['🚪', '#0EA5E9'],
  FEEDBACK: ['⭐', '#F59E0B'], PASSWORD_RESET: ['🔑', '#475569'], NOTICE: ['📢', '#1447E6'],
};
export function styled(title, source) {
  const [mark, color] = STYLE[source] || STYLE.NOTICE;
  const t = String(title || '').trim();
  // Professional look (sheet 25 Dec): no emoji in the title on the phone; the school icon + category colour mark the type
  void mark;
  return { title: t.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '') || t, color };
}
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** Sends one message to every phone of these users. Returns { sent, failed, devices }. Never throws. */
export async function sendToUsers(userIds, { title, body = '', data = {} }) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length || !pushConfigured()) return { sent: 0, failed: 0, devices: 0, configured: pushConfigured() };
  const rows = await DeviceToken.find({ userId: { $in: ids } }).select('token').lean();
  const tokens = [...new Set(rows.map((x) => x.token))];
  if (!tokens.length) return { sent: 0, failed: 0, devices: 0, configured: true };
  let auth;
  try { auth = await accessToken(); } catch (e) { console.error('[push]', e.message); return { sent: 0, failed: tokens.length, devices: tokens.length, configured: true, error: e.message }; }
  const url = `https://fcm.googleapis.com/v1/projects/${account().projectId}/messages:send`;
  const strData = Object.fromEntries(Object.entries(data).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
  const look = styled(title, strData.source);
  let sent = 0, failed = 0, lastError = '';
  const stale = [];
  // Firebase HTTP v1 sends one phone per call: send 10 at a time.
  for (let i = 0; i < tokens.length; i += 10) {
    await Promise.all(tokens.slice(i, i + 10).map(async (token) => {
      try {
        const r = await fetch(url, {
          method: 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
          body: JSON.stringify({ message: {
            token, notification: { title: clip(look.title, 90), body: clip(body, 240) }, data: strData,
            android: { priority: 'high', notification: {
              channel_id: 'school', icon: 'ic_stat_school', color: look.color, sound: 'default', default_vibrate_timings: true,
              notification_priority: 'PRIORITY_HIGH', visibility: 'PUBLIC', ...(strData.notificationId ? { tag: strData.notificationId } : {}),
            } },
          } }),
        });
        if (r.ok) { sent++; return; }
        failed++;
        const err = await r.json().catch(() => ({}));
        const code = JSON.stringify(err?.error?.details || []) + (err?.error?.status || '');
        lastError = err?.error?.message || `HTTP ${r.status}`;
        // The app was uninstalled or the token expired: forget this phone.
        if (r.status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(code) || (r.status === 400 && /token/i.test(lastError))) stale.push(token);
      } catch (e) { failed++; lastError = e.message; }
    }));
  }
  if (stale.length) await DeviceToken.deleteMany({ token: { $in: stale } }).catch(() => {});
  if (failed) console.error(`[push] ${failed} failed: ${lastError}`);
  return { sent, failed, devices: tokens.length, configured: true, ...(failed ? { error: lastError } : {}) };
}

// ---------- who should get a Notification record (same rules as the notice board in the app)
async function recipientsOf(n) {
  const school = { schoolId: n.schoolId, isActive: { $ne: false } };
  const inBranch = (u) => !u.branchId || !n.branchId || String(u.branchId) === String(n.branchId);
  const byRole = async (roles) => (await User.find({ ...school, role: { $in: roles } }).select('_id branchId').lean()).filter(inBranch).map((u) => u._id);
  switch (n.audience) {
    case 'TARGETED': return n.recipientUserIds || [];
    case 'PARENTS': return byRole(['PARENT']);
    case 'TEACHERS': return byRole(['TEACHER']);
    case 'STUDENTS': return byRole(['STUDENT']);
    case 'CLASS': {
      if (!n.classId) return [];
      const students = await Student.find({ schoolId: n.schoolId, classId: n.classId, status: 'ACTIVE' }).select('parentIds userId').lean();
      const parents = await Parent.find({ schoolId: n.schoolId, _id: { $in: students.flatMap((s) => s.parentIds || []) } }).select('userId').lean();
      return [...parents.map((p) => p.userId), ...students.map((s) => s.userId)];
    }
    case 'ALL':
    default: return byRole(['TEACHER', 'PARENT', 'STUDENT']);
  }
}

/** Screen the app opens when the notification is tapped. */
function screenFor(n) {
  switch (n.source) {
    case 'HOMEWORK': return '/m/homework';
    case 'MEETING': return '/m/meetings';
    case 'LEAVE_DECISION': return '/m/leaves';
    case 'FEE_PAYMENT': case 'FEE_DUE': case 'FEE_INVOICE': return '/m/fee-invoices';
    case 'RESULTS': return '/exams/results';
    case 'TRANSPORT': return '/track-bus';            // parents: bus started / arriving / reached
    case 'TRANSPORT_DRIVER': return '/driver';        // driver: start your trip
    case 'TRANSPORT_ALERT': return '/transport/live'; // admin: trip not started
    case 'LOGISTICS': case 'LOGISTICS_ALERT': return '/logistics';   // transport manager / admin: SOS, safety, expiry alerts
    case 'LOGISTICS_PARENT': return '/my-transport';                // parents: request decided, breakdown, bus replaced
    case 'LOGISTICS_CREW': return '/driver';                        // driver / attendant
    default: return `/m/notifications/${n._id}`;
  }
}

const istHour = () => (new Date().getUTCHours() + 5.5 + (new Date().getUTCMinutes() / 60)) % 24;

/**
 * Pushes Notification records that are active now and not sent yet. Only looks at notices whose
 * start (From date, or creation time) is in the last 36 hours, so old notices are never sent.
 * Pass { schoolId } to check one school (after a request), or nothing (cron: all schools).
 */
export async function deliverDueNotifications(filter = {}) {
  if (!pushConfigured()) return { pushed: 0, configured: false };
  const now = new Date(), since = new Date(now.getTime() - 36 * 3600 * 1000);
  const dayStart = new Date(now.toISOString().slice(0, 10));
  const due = await Notification.find({
    ...filter, pushedAt: null,
    $and: [
      { $or: [{ fromDate: { $gte: since, $lte: now } }, { fromDate: null, createdAt: { $gte: since } }, { fromDate: { $exists: false }, createdAt: { $gte: since } }] },
      { $or: [{ toDate: null }, { toDate: { $exists: false } }, { toDate: { $gte: dayStart } }] },
    ],
  }).sort({ createdAt: 1 }).limit(30).lean();
  let pushed = 0;
  const quiet = istHour() >= 21 || istHour() < 7;
  for (const n of due) {
    // Scheduled for later (From date set well after it was created): no pushes at night – wait for 7 AM.
    const scheduled = n.fromDate && new Date(n.fromDate).getTime() > new Date(n.createdAt).getTime() + 10 * 60 * 1000;
    if (scheduled && quiet) continue;
    // Claim it first so two runs never send the same notice twice.
    const claimed = await Notification.findOneAndUpdate({ _id: n._id, pushedAt: null }, { $set: { pushedAt: now } }, { new: true }).lean();
    if (!claimed) continue;
    try {
      const users = (await recipientsOf(n)).map(String).filter((id) => id !== String(n.createdBy || ''));
      const r = await sendToUsers(users, { title: n.title, body: n.body || '', data: { url: screenFor(n), notificationId: n._id, source: n.source || 'NOTICE' } });
      whatsappNotice(n.schoolId, users, { title: n.title, body: n.body || '', source: n.source || 'NOTICE' }).catch(() => {});   // WhatsApp copy if the school switched it on
      pushed += r.sent;
      // Nobody had a registered phone yet: try again later (e.g. right after a parent installs the app and allows
      // notifications), as long as the notice is still recent. Sent to at least one phone = done.
      if (!r.devices) await Notification.updateOne({ _id: n._id }, { $unset: { pushedAt: 1 } });
    } catch (e) { console.error('[push] notice', String(n._id), e.message); }
  }
  return { pushed, checked: due.length, configured: true };
}

/** Express middleware: after any change made by a school login, send the notices that became due. */
export function pushAfterChanges(req, res, next) {
  if (req.method !== 'GET') {
    res.on('finish', () => {
      const schoolId = req.user?.schoolId;
      if (!schoolId || res.statusCode >= 400 || !pushConfigured()) return;
      deliverDueNotifications({ schoolId }).catch((e) => console.error('[push]', e.message));
    });
  }
  next();
}

/** Tests only: forget the cached Google sign-in. */
export function resetPushAuth() { cached = null; }
