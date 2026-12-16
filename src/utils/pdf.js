// Tiny dependency-free PDF writer (A4, Helvetica). Works on Node and on Cloudflare Workers.
// Coordinates are in points measured from the TOP-LEFT of the page. Text is limited to Latin characters.
const W = 595, H = 842;
// Helvetica in a plain PDF only has Latin letters: map common typographic characters first, the rest become '?'.
const MAP = { '\u2013': '-', '\u2014': '-', '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"', '\u2026': '...', '\u20B9': 'Rs.', '\u2022': '-', '\u2192': '->', '\u00D7': 'x' };
const clean = (s) => String(s ?? '').replace(/[\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u20B9\u2022\u2192]/g, (c) => MAP[c]).replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const esc = (s) => clean(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const num = (n) => (Math.round(n * 100) / 100).toString();
export const textWidth = (s, size, bold = false) => [...clean(s)].reduce((w, c) => w + (/[0-9]/.test(c) ? 0.556 : /[ilj.,:;'|!]/.test(c) ? 0.26 : /[A-Z]/.test(c) ? 0.68 : /[mwMW]/.test(c) ? 0.8 : 0.52) * (bold ? 1.06 : 1), 0) * size;

/** Width/height of a baseline or progressive JPEG (reads the SOF marker). Returns null if it is not a JPEG. */
export function jpegSize(buf) {
  if (!buf || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
    if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), components: buf[i + 9] };
    }
    i += 2 + len;
  }
  return null;
}
export const hexToRgb = (hex, fallback = [20, 71, 230]) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : fallback;
};
/** Splits text into lines that fit `width` points. */
export function wrapText(str, width, size, bold = false) {
  const out = [];
  for (const para of String(str ?? '').split(/\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, bold) <= width || !line) line = next; else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export class Pdf {
  constructor() { this.pages = []; this.images = []; this.addPage(); }
  addPage() { this.ops = []; this.pages.push(this.ops); return this; }
  /** Draws a JPEG (Buffer). Returns false if the bytes are not a usable JPEG. */
  image(x, y, w, h, jpeg) {
    const size = jpegSize(jpeg);
    if (!size || ![1, 3].includes(size.components)) return false;
    let img = this.images.find((i) => i.buf === jpeg);
    if (!img) { img = { buf: jpeg, ...size, name: `Im${this.images.length + 1}` }; this.images.push(img); }
    this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(H - y - h)} cm /${img.name} Do Q`);
    return true;
  }
  color([r, g, b]) { return `${num(r / 255)} ${num(g / 255)} ${num(b / 255)}`; }
  text(x, y, str, { size = 10, bold = false, color = [30, 41, 59], align = 'left' } = {}) {
    const w = textWidth(str, size, bold);
    const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${this.color(color)} rg ${num(px)} ${num(H - y)} Td (${esc(str)}) Tj ET`);
    return this;
  }
  rect(x, y, w, h, { fill, stroke } = {}) {
    if (fill) this.ops.push(`${this.color(fill)} rg ${num(x)} ${num(H - y - h)} ${num(w)} ${num(h)} re f`);
    if (stroke) this.ops.push(`${this.color(stroke)} RG 0.6 w ${num(x)} ${num(H - y - h)} ${num(w)} ${num(h)} re S`);
    return this;
  }
  line(x1, y1, x2, y2, c = [210, 219, 232]) { this.ops.push(`${this.color(c)} RG 0.6 w ${num(x1)} ${num(H - y1)} m ${num(x2)} ${num(H - y2)} l S`); return this; }
  build() {
    const objs = [];                                   // objs[i] is the body of object i+1
    const pageIds = this.pages.map((_, i) => 5 + i * 2);
    const imgBase = 5 + this.pages.length * 2;         // image objects come after the pages
    const xobj = this.images.length ? ` /XObject << ${this.images.map((im, k) => `/${im.name} ${imgBase + k} 0 R`).join(' ')} >>` : '';
    objs.push('<< /Type /Catalog /Pages 2 0 R >>');
    objs.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pages.length} >>`);
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    this.pages.forEach((ops, i) => {
      const body = ops.join('\n');
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobj} >> /Contents ${6 + i * 2} 0 R >>`);
      objs.push(`<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`);
    });
    for (const im of this.images) {
      objs.push(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /${im.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.buf.length} >>\nstream\n${im.buf.toString('latin1')}\nendstream`);
    }
    let out = '%PDF-1.4\n'; const offsets = [];
    objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(out, 'latin1');
  }
}
