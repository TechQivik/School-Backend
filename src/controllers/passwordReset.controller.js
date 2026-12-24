// Forgot password (sheet 24 Dec #50).
// 1. POST /auth/forgot-password { email } -> a one-time reset link (valid 30 minutes) is e-mailed when an e-mail service is set up
//    (Hostinger env: RESEND_API_KEY or BREVO_API_KEY, plus MAIL_FROM). The school admin also gets an in-app notice
//    ("X asked to reset the password"), so they can reset it from User accounts when no e-mail arrives.
// 2. POST /auth/reset-password { token, password } -> sets the new password.
// The answer never says whether the e-mail is registered.
import crypto from 'node:crypto';
import User from '../models/User.js';
import { Notification } from '../models/ops.models.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TTL_MIN = 30;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const siteUrl = () => (process.env.APP_URL || (process.env.CLIENT_ORIGIN || '').split(',')[0] || '').trim().replace(/\/$/, '');
const ROLE_TEXT = { SCHOOL_ADMIN: 'School admin', PRINCIPAL: 'Principal', CORRESPONDENT: 'Correspondent', TEACHER: 'Staff', PARENT: 'Parent', STUDENT: 'Student', SUPER_ADMIN: 'Super admin' };

export const mailConfigured = () => !!((process.env.RESEND_API_KEY || process.env.BREVO_API_KEY) && process.env.MAIL_FROM);

async function sendMail(to, subject, html, text) {
  const from = process.env.MAIL_FROM;
  if (process.env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, html, text }) });
    if (!r.ok) throw new Error(`Resend ${r.status}`);
    return;
  }
  if (process.env.BREVO_API_KEY) {
    const m = String(from).match(/^(.*)<(.+)>$/);
    const sender = m ? { name: m[1].trim().replace(/^"|"$/g, ''), email: m[2].trim() } : { email: from };
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ sender, to: [{ email: to }], subject, htmlContent: html, textContent: text }) });
    if (!r.ok) throw new Error(`Brevo ${r.status}`);
  }
}

export const forgotPassword = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter the e-mail you sign in with.');
  const generic = mailConfigured()
    ? 'If this e-mail is registered, a password reset link has been sent to it. The link works for 30 minutes. No e-mail? Ask your school office to reset your password.'
    : 'Your request has been sent to your school office. They will reset your password and share the new one with you.';
  const user = await User.findOne({ email, isActive: true });
  if (!user) return res.json({ success: true, message: generic, data: { emailed: mailConfigured() } });

  const token = crypto.randomBytes(32).toString('hex');
  await User.updateOne({ _id: user._id }, { $set: { resetTokenHash: sha(token), resetTokenExpires: new Date(Date.now() + TTL_MIN * 60000) } });
  if (mailConfigured() && siteUrl()) {
    const link = `${siteUrl()}/reset-password?token=${token}`;
    const text = `Hello ${user.name},\n\nWe received a request to reset your password. Open this link within ${TTL_MIN} minutes to choose a new password:\n${link}\n\nIf you did not ask for this, you can ignore this e-mail.`;
    const html = `<p>Hello ${String(user.name).replace(/[<>&]/g, '')},</p><p>We received a request to reset your password. Click the button within ${TTL_MIN} minutes to choose a new password.</p><p><a href="${link}" style="background:#1d63ed;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Reset password</a></p><p style="color:#64748b;font-size:13px">If you did not ask for this, you can ignore this e-mail.</p>`;
    try { await sendMail(user.email, 'Reset your password', html, text); } catch (e) { console.error('Password reset e-mail failed:', e.message); }
  }
  // Tell the school admins too (in-app), so they can help from User accounts.
  if (user.schoolId && !['SCHOOL_ADMIN', 'SUPER_ADMIN'].includes(user.role)) {
    const admins = await User.find({ schoolId: user.schoolId, role: { $in: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] }, isActive: true }).select('_id branchId').lean();
    if (admins.length) {
      await Notification.create({ schoolId: user.schoolId, branchId: user.branchId || admins[0].branchId, title: 'Password reset request',
        body: `${user.name} (${ROLE_TEXT[user.role] || user.role}, ${user.email}) asked to reset their password. You can set a new password in User accounts.`,
        audience: 'TARGETED', recipientUserIds: admins.map((a) => a._id), fromDate: new Date(), source: 'PASSWORD_RESET', createdBy: user._id }).catch(() => {});
    }
  }
  res.json({ success: true, message: generic, data: { emailed: mailConfigured() } });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body || {};
  if (!token || !/^[a-f0-9]{64}$/.test(String(token))) throw new HttpError(400, 'This reset link is not valid. Ask for a new one.');
  if (String(password || '').length < 10) throw new HttpError(400, 'Password must be at least 10 characters.');
  const user = await User.findOne({ resetTokenHash: sha(token), resetTokenExpires: { $gt: new Date() }, isActive: true }).select('+password');
  if (!user) throw new HttpError(400, 'This reset link has expired or was already used. Ask for a new one.');
  user.password = String(password);
  user.resetTokenHash = undefined; user.resetTokenExpires = undefined;
  await user.save();
  res.json({ success: true, message: 'Password changed. You can sign in with the new password now.' });
});
