// Razorpay online payments.
//
// Fee money goes straight to each school's own Razorpay account: the School Admin enters the school's
// Key ID + Key secret (and, optionally, a webhook secret) in School settings → Online payments.
// The key secret is stored encrypted and is never sent back to any browser or app.
//
// School plan renewals are paid to the platform's account. Its keys are Cloudflare secrets, never in GitHub:
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and (optional) RAZORPAY_WEBHOOK_SECRET.
// Optional secret PAYMENTS_ENCRYPTION_KEY encrypts the schools' secrets (JWT_SECRET is used when it is not set).
import crypto from 'node:crypto';
import { envValue } from '../ai/provider.js';
import HttpError from './httpError.js';

const cfg = (k) => envValue(k) || process.env?.[k] || '';
const API = 'https://api.razorpay.com/v1';

export const platformKeys = () => ({ keyId: cfg('RAZORPAY_KEY_ID').trim(), keySecret: cfg('RAZORPAY_KEY_SECRET').trim(), webhookSecret: cfg('RAZORPAY_WEBHOOK_SECRET').trim() });
export const platformConfigured = () => { const k = platformKeys(); return !!(k.keyId && k.keySecret); };
export const keyMode = (keyId) => (/^rzp_live_/.test(keyId || '') ? 'LIVE' : /^rzp_test_/.test(keyId || '') ? 'TEST' : '');
export const KEY_ID_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]{8,32}$/;

// ---------- secrets at rest (AES-256-GCM)
function encKey() {
  const base = cfg('PAYMENTS_ENCRYPTION_KEY') || cfg('JWT_SECRET');
  if (!base) throw new HttpError(500, 'Server is missing JWT_SECRET.');
  return crypto.createHash('sha256').update(`payments:${base}`).digest();
}
export function sealSecret(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}
export function openSecret(sealed) {
  if (!sealed) return '';
  try {
    const [v, iv, tag, data] = String(sealed).split(':');
    if (v !== 'v1') return '';
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch { return ''; } // server key changed: the School Admin has to enter the secret again
}

/** The school's own keys (secret decrypted), or null when online fee payment is not set up / switched off. */
export function schoolKeys(school) {
  const p = school?.onlinePayments || {};
  if (!p.enabled || !p.keyId) return null;
  const keySecret = openSecret(p.keySecretEnc);
  if (!keySecret) return null;
  return { keyId: p.keyId, keySecret, webhookSecret: openSecret(p.webhookSecretEnc) };
}

// ---------- signatures
const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
/** Checkout: order_id|payment_id */
export const checkoutSignatureOk = (secret, orderId, paymentId, signature) => same(hmac(secret, `${orderId}|${paymentId}`), signature);
/** Payment link return: link_id|reference_id|status|payment_id */
export const linkSignatureOk = (secret, q) => same(hmac(secret, `${q.razorpay_payment_link_id}|${q.razorpay_payment_link_reference_id}|${q.razorpay_payment_link_status}|${q.razorpay_payment_id}`), q.razorpay_signature);
/** Webhook: the raw request body */
export const webhookSignatureOk = (secret, raw, signature) => !!secret && same(hmac(secret, raw), signature);

// ---------- API
export async function rzp(keys, method, path, body) {
  let r;
  try {
    r = await fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    // Not 502: hosting proxies (Hostinger) replace a 502 from the app with their own "Bad Gateway" page, hiding this message.
    console.error('[razorpay] could not reach api.razorpay.com:', e?.cause?.code || e?.message || e);
    throw new HttpError(400, `Could not reach Razorpay from the server (${e?.cause?.code || e?.message || 'network error'}). Please try again.`);
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) throw new HttpError(400, 'Razorpay did not accept the Key ID / Key secret. Check them in Razorpay → Account & Settings → API keys.');
  if (!r.ok) { console.error('[razorpay]', method, path, r.status, j?.error?.description || ''); throw new HttpError(400, `Razorpay: ${j?.error?.description || `request failed (${r.status})`}`); }
  return j;
}

/** Rupees → paise (whole number). */
export const paise = (rupees) => Math.round(Number(rupees) * 100);
