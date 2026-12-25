import { Pdf, textWidth } from './pdf.js';

const cap = (s) => String(s || '').replace(/(^|[\s(\-/])([a-z])/g, (_, p, c) => p + c.toUpperCase());
const dt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }) : '-');
const INK = [30, 41, 59], MUTED = [100, 116, 139], BLUE = [29, 99, 237], GOLD = [180, 130, 20];
const color = (value, fallback) => /^#[0-9a-fA-F]{6}$/.test(String(value || ''))
  ? [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16))
  : fallback
const classText = (c) => (c ? `${cap(c.name)}${c.section ? (cap(c.name).length <= 3 ? '' : ' - ') + String(c.section).toUpperCase() : ''}` : '-');

export const CERT_TITLES = { BONAFIDE: 'BONAFIDE CERTIFICATE', TC: 'TRANSFER CERTIFICATE', CONDUCT: 'CONDUCT CERTIFICATE', ACHIEVEMENT: 'CERTIFICATE OF ACHIEVEMENT' };

function wrap(text, width, size) {
  const lines = []; let line = '';
  for (const w of String(text).split(/\s+/)) {
    const next = line ? `${line} ${w}` : w;
    if (textWidth(next, size) > width && line) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function body({ cert, student, cls, year }) {
  const name = cap(student?.name || 'the student'), adm = student?.admissionNo || '-', klass = classText(cls), yr = year ? ` during the academic year ${year}` : '';
  const remark = cert.remark ? cert.remark.trim() : '';
  switch (cert.type) {
    case 'TC': return [
      `This is to certify that ${name} (Admission No. ${adm}), born on ${dt(student?.dob)}, was a student of this school and studied up to Class ${klass}${yr}.`,
      `He / She is leaving the school on ${dt(cert.issuedOn)}. All dues to the school have been cleared and he / she is permitted to join another institution.`,
      `Conduct and character: ${remark || 'Good'}.`];
    case 'CONDUCT': return [
      `This is to certify that ${name} (Admission No. ${adm}) is a student of Class ${klass}${yr}.`,
      `During this period his / her conduct and character have been ${remark || 'good'}.`];
    case 'ACHIEVEMENT': return [
      `This certificate is proudly presented to ${name} of Class ${klass}${yr}.`,
      remark || 'In recognition of outstanding achievement and dedication.',
      'We congratulate the student and wish continued success.'];
    default: return [
      `This is to certify that ${name} (Admission No. ${adm}) is a bonafide student of this school, studying in Class ${klass}${yr}.`,
      `This certificate is issued on request ${remark ? `for the purpose of ${remark}` : 'for official purposes'}.`];
  }
}

function drawPage(pdf, { cert, school, student, cls, year }) {
  const design = school?.certificateDesign || {}
  const accent = color(design.accentColor, BLUE), border = color(design.borderColor, GOLD)
  pdf.rect(24, 24, 547, 794, { stroke: accent }); pdf.rect(32, 32, 531, 778, { stroke: border });
  pdf.text(297, 100, cap(school?.name || 'School'), { size: 24, bold: true, color: accent, align: 'center' });
  pdf.text(297, 122, [school?.city, school?.state].filter(Boolean).join(', '), { size: 11, color: MUTED, align: 'center' });
  pdf.line(120, 142, 475, 142, border);
  pdf.text(297, 196, CERT_TITLES[cert.type] || 'CERTIFICATE', { size: 22, bold: true, color: INK, align: 'center' });
  pdf.text(60, 250, `Serial No: ${cert.serialNo || '-'}`, { size: 10, color: MUTED });
  pdf.text(535, 250, `Date: ${dt(cert.issuedOn)}`, { size: 10, color: MUTED, align: 'right' });
  let y = 310;
  for (const para of body({ cert, student, cls, year })) {
    for (const line of wrap(para, 455, 13)) { pdf.text(70, y, line, { size: 13, color: INK }); y += 24; }
    y += 14;
  }
  pdf.line(70, 700, 220, 700, MUTED); pdf.text(145, 716, design.classTeacherLabel || 'Class Teacher', { size: 10, color: MUTED, align: 'center' });
  pdf.line(375, 700, 525, 700, MUTED); pdf.text(450, 716, design.principalLabel || 'Principal', { size: 10, color: MUTED, align: 'center' });
  pdf.text(297, 790, design.footerText || 'This is a computer generated certificate.', { size: 8, color: MUTED, align: 'center' });
}

/** items: [{ cert, school, student, cls, year }] -> one PDF, one page per certificate */
export function buildCertificatesPdf(items) {
  const pdf = new Pdf();
  items.forEach((it, i) => { if (i) pdf.addPage(); drawPage(pdf, it); });
  return pdf.build();
}
