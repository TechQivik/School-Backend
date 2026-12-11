// Tiny dependency-free PDF writer (A4, Helvetica). Works on Node and on Cloudflare Workers.
// Coordinates are in points measured from the TOP-LEFT of the page. Text is limited to Latin characters.
const W = 595, H = 842;
const clean = (s) => String(s ?? '').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const esc = (s) => clean(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const num = (n) => (Math.round(n * 100) / 100).toString();
export const textWidth = (s, size, bold = false) => [...clean(s)].reduce((w, c) => w + (/[0-9]/.test(c) ? 0.556 : /[ilj.,:;'|!]/.test(c) ? 0.26 : /[A-Z]/.test(c) ? 0.68 : /[mwMW]/.test(c) ? 0.8 : 0.52) * (bold ? 1.06 : 1), 0) * size;

export class Pdf {
  constructor() { this.pages = []; this.addPage(); }
  addPage() { this.ops = []; this.pages.push(this.ops); return this; }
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
    objs.push('<< /Type /Catalog /Pages 2 0 R >>');
    objs.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pages.length} >>`);
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    this.pages.forEach((ops, i) => {
      const body = ops.join('\n');
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
      objs.push(`<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`);
    });
    let out = '%PDF-1.4\n'; const offsets = [];
    objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(out, 'latin1');
  }
}
