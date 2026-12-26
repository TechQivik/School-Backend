// QR codes on ID cards / hall tickets, and checking a scanned code.
// The code holds no personal data: "SQ1.<S|T>.<id>.<signature>". The signature (HMAC with the server secret and the school)
// makes a printed or photocopied code from another school, or a made-up code, fail.
import crypto from 'crypto';
import QRCode from 'qrcode';

const secret = () => process.env.QR_SECRET || process.env.JWT_SECRET || 'school-qr';
const sig = (schoolId, kind, id) => crypto.createHmac('sha256', secret()).update(`${schoolId}:${kind}:${id}`).digest('base64url').slice(0, 12);

export function qrToken(schoolId, kind, id) { return `SQ1.${kind}.${id}.${sig(schoolId, kind, id)}`; }

/** -> { kind: 'S'|'T', id } or null when the code is not valid for this school. */
export function readToken(schoolId, code) {
  const m = /^SQ1\.([ST])\.([a-f\d]{24})\.([\w-]{12})$/i.exec(String(code || '').trim());
  if (!m) return null;
  const expect = sig(schoolId, m[1].toUpperCase(), m[2].toLowerCase());
  const a = Buffer.from(expect), b = Buffer.from(m[3]);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? { kind: m[1].toUpperCase(), id: m[2].toLowerCase() } : null;
}

/** The QR as a small SVG (black squares on white), ready to put in a page. */
export function qrSvg(text, size = 120) {
  const q = QRCode.create(String(text), { errorCorrectionLevel: 'M' });
  const n = q.modules.size, d = q.modules.data, m = 2;   // 2-module quiet zone
  let path = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (d[y * n + x]) path += `M${x + m} ${y + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** The QR as a matrix (for drawing in our PDFs). */
export function qrMatrix(text) {
  const q = QRCode.create(String(text), { errorCorrectionLevel: 'M' });
  return { size: q.modules.size, data: q.modules.data };
}
