// WhatsApp alerts through Meta WhatsApp Cloud API.
// Server env (Hostinger, never GitHub): WHATSAPP_TOKEN (permanent access token), WHATSAPP_PHONE_ID (phone number ID).
// Messages use one approved "utility" template (default name school_alert, 2 body variables: {{1}} title, {{2}} message),
// because WhatsApp only allows templates for messages the school starts. School settings choose which alerts go to WhatsApp.
import { WhatsAppLog } from '../models/extra.models.js';
import School from '../models/School.js';
import User from '../models/User.js';
import { Parent, Student, Teacher } from '../models/academic.models.js';

export const whatsappConfigured = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);
// notification source -> WhatsApp alert group (School settings → WhatsApp → alerts)
export const EVENT_OF = { ATTENDANCE: 'ATTENDANCE', ABSENCE: 'ATTENDANCE', GATE: 'ATTENDANCE', FEE_INVOICE: 'FEE_INVOICE', FEE_DUE: 'FEE_DUE', FEE_PAYMENT: 'FEE_INVOICE',
  TRANSPORT: 'TRANSPORT', RESULTS: 'RESULTS', MARKS: 'RESULTS', NOTICE: 'NOTICE', HOMEWORK: 'HOMEWORK', LEAVE_DECISION: 'LEAVE', MEETING: 'NOTICE' };

/** Indian mobile number -> "91XXXXXXXXXX", or '' when it is not a valid mobile. */
export function waNumber(phone) {
  const d = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 10 ? d : '';
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : '';
}
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

async function post(to, template, language, params) {
  const r = await fetch(`https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST', headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template',
      template: { name: template, language: { code: language }, components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }] } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `WhatsApp error ${r.status}`);
  return j?.messages?.[0]?.id || '';
}

/** Phone numbers of these users: the parent's own number, else the parent phone on the child's record. */
async function phonesOf(schoolId, userIds) {
  const users = await User.find({ _id: { $in: userIds }, schoolId }).select('phone role').lean();
  const out = new Map();
  for (const u of users) { const n = waNumber(u.phone); if (n) out.set(String(u._id), n); }
  const missing = users.filter((u) => !out.has(String(u._id))).map((u) => u._id);
  if (missing.length) {
    const parents = await Parent.find({ schoolId, userId: { $in: missing } }).select('userId phone').lean();
    for (const p of parents) { const n = waNumber(p.phone); if (n) out.set(String(p.userId), n); }
    const students = await Student.find({ schoolId, userId: { $in: missing } }).select('userId parentPhone').lean();
    for (const s of students) if (!out.has(String(s.userId))) { const n = waNumber(s.parentPhone); if (n) out.set(String(s.userId), n); }
    const staff = await Teacher.find({ schoolId, userId: { $in: missing } }).select('userId phone').lean();
    for (const t of staff) if (!out.has(String(t.userId))) { const n = waNumber(t.phone); if (n) out.set(String(t.userId), n); }
  }
  return out;
}

/** Sends a notice to WhatsApp for these users if the school switched it on for this kind of alert. Never throws. */
export async function whatsappNotice(schoolId, userIds, { title, body, source = 'NOTICE' }) {
  try {
    if (!whatsappConfigured() || !userIds?.length) return { sent: 0 };
    const school = await School.findById(schoolId).select('name whatsapp').lean();
    const cfg = school?.whatsapp;
    if (!cfg?.enabled || !(cfg.events || []).includes(EVENT_OF[source] || 'NOTICE')) return { sent: 0, skipped: 'off' };
    const since = new Date(Date.now() - 864e5);
    const used = await WhatsAppLog.countDocuments({ schoolId, status: 'SENT', createdAt: { $gte: since } });
    const phones = await phonesOf(schoolId, userIds);
    let sent = 0, n = used;
    for (const [userId, to] of [...new Set([...phones.entries()].map((e) => JSON.stringify(e)))].map((x) => JSON.parse(x))) {
      if (n >= (cfg.dailyLimit || 1000)) { await WhatsAppLog.create({ schoolId, to, userId, source, title: clip(title, 120), status: 'SKIPPED', error: 'Daily limit reached' }); continue; }
      try {
        const id = await post(to, cfg.template || 'school_alert', cfg.language || 'en', [clip(`${school.name}: ${title}`, 200), clip(body, 900)]);
        await WhatsAppLog.create({ schoolId, to, userId, source, title: clip(title, 120), status: 'SENT', messageId: id }); sent++; n++;
      } catch (e) { await WhatsAppLog.create({ schoolId, to, userId, source, title: clip(title, 120), status: 'FAILED', error: clip(e.message, 300) }); }
    }
    return { sent };
  } catch (e) { console.error('[whatsapp]', e.message); return { sent: 0, error: e.message }; }
}

/** Settings page "Send test message". Throws with Meta's reason. */
export async function whatsappTest(schoolId, phone) {
  if (!whatsappConfigured()) throw new Error('WhatsApp is not set up on the server. Add WHATSAPP_TOKEN and WHATSAPP_PHONE_ID in Hostinger and redeploy.');
  const to = waNumber(phone); if (!to) throw new Error('Enter a valid 10-digit mobile number.');
  const school = await School.findById(schoolId).select('name whatsapp').lean();
  const id = await post(to, school?.whatsapp?.template || 'school_alert', school?.whatsapp?.language || 'en', [`${school?.name || 'School'}: Test message`, 'WhatsApp alerts are working for your school app.']);
  await WhatsAppLog.create({ schoolId, to, source: 'TEST', title: 'Test message', status: 'SENT', messageId: id });
  return id;
}
