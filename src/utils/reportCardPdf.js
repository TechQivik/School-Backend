// Report card PDF (A4) in the school's own design: logo, colours, layout, sections and signatures.
import { Pdf, hexToRgb, textWidth, wrapText } from './pdf.js';

const W = 595, M = 36;
const dd = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
const mix = (rgb, t) => rgb.map((c) => Math.round(c + (255 - c) * t)); // lighten
const fit = (s, width, size, bold) => { let t = String(s ?? ''); if (textWidth(t, size, bold) <= width) return t; while (t.length > 1 && textWidth(t + '...', size, bold) > width) t = t.slice(0, -1); return t + '...'; };
export const DEFAULT_DESIGN = { layout: 'modern', primaryColor: '#1447e6', accentColor: '#f59e0b', title: 'Progress Report', subtitle: '', showRank: true, showAttendance: true, showGradeScale: true, showRemarks: true, remarksLabel: "Class teacher's remarks", signatures: ['Class Teacher', 'Principal', 'Parent'], footerNote: '' };

export function logoBuffer(dataUrl) {
  const m = /^data:image\/jpe?g;base64,(.+)$/i.exec(String(dataUrl || ''));
  return m ? Buffer.from(m[1], 'base64') : null;
}

function header(pdf, d, school, P, A, logo) {
  const place = [school?.city, school?.state].filter(Boolean).join(', ');
  const sub = d.subtitle || place;
  if (d.layout === 'modern') {
    pdf.rect(0, 0, W, 96, { fill: P });
    pdf.rect(0, 96, W, 5, { fill: A });
    let x = M;
    if (logo) { pdf.rect(M - 4, 14, 72, 72, { fill: [255, 255, 255] }); if (pdf.image(M, 18, 64, 64, logo)) x = M + 84; }
    pdf.text(x, 46, fit(school?.name || 'School', W - x - M, 20, true), { size: 20, bold: true, color: [255, 255, 255] });
    if (sub) pdf.text(x, 66, fit(sub, W - x - M, 10), { size: 10, color: mix(P, 0.75) });
    return 122;
  }
  if (d.layout === 'classic') {
    let y = 30;
    if (logo && pdf.image(W / 2 - 30, y, 60, 60, logo)) y += 84; else y += 10;
    pdf.text(W / 2, y, fit(school?.name || 'School', W - 2 * M, 20, true), { size: 20, bold: true, color: P, align: 'center' });
    if (sub) pdf.text(W / 2, y + 17, fit(sub, W - 2 * M, 10), { size: 10, color: [100, 116, 139], align: 'center' });
    pdf.rect(M, y + 28, W - 2 * M, 2, { fill: P }); pdf.rect(M, y + 32, W - 2 * M, 1, { fill: A });
    return y + 52;
  }
  // minimal
  let x = M;
  if (logo && pdf.image(M, 28, 52, 52, logo)) x = M + 64;
  pdf.text(x, 52, fit(school?.name || 'School', W - x - M, 18, true), { size: 18, bold: true, color: [15, 23, 42] });
  if (sub) pdf.text(x, 69, fit(sub, W - x - M, 10), { size: 10, color: [100, 116, 139] });
  pdf.line(M, 92, W - M, 92, P);
  return 112;
}

/** cards: [{ name, rollNo, admissionNo, subjects:[{subject,maxMarks,passMarks,marks,absent,grade,pass}], total, max, percentage, grade, result, rank, attendance, remark }] */
export function buildReportCardPdf({ school, exam, cls, year, cards, outOf, scale, design }) {
  const d = { ...DEFAULT_DESIGN, ...(design || {}) };
  const P = hexToRgb(d.primaryColor), A = hexToRgb(d.accentColor, [245, 158, 11]);
  const logo = logoBuffer(d.logo);
  const pdf = new Pdf();
  cards.forEach((c, idx) => {
    if (idx) pdf.addPage();
    let y = header(pdf, d, school, P, A, logo);
    // title
    pdf.text(W / 2, y, (d.title || 'Progress Report').toUpperCase(), { size: 14, bold: true, color: P, align: 'center' });
    pdf.text(W / 2, y + 16, [exam.name, exam.term, year].filter(Boolean).join('  ·  '), { size: 10, color: [71, 85, 105], align: 'center' });
    y += 32;
    // student box
    pdf.rect(M, y, W - 2 * M, 58, { fill: mix(P, 0.93), stroke: mix(P, 0.7) });
    const info = [['Student', c.name], ['Class', `${cls?.name || ''}${cls?.section ? ' ' + cls.section : ''}`], ['Roll no', c.rollNo || '-'], ['Admission no', c.admissionNo || '-']];
    if (d.showAttendance && c.attendance) info.push(['Attendance', `${c.attendance.present} / ${c.attendance.total} days (${Math.round((c.attendance.present / c.attendance.total) * 100)}%)`]);
    if (exam.startDate) info.push(['Exam dates', `${dd(exam.startDate)}${exam.endDate ? ' – ' + dd(exam.endDate) : ''}`]);
    info.slice(0, 6).forEach(([k, v], i) => {
      const col = i % 2, row = Math.floor(i / 2), x = M + 12 + col * ((W - 2 * M) / 2);
      pdf.text(x, y + 17 + row * 16, k, { size: 8.5, color: [100, 116, 139] });
      pdf.text(x + 78, y + 17 + row * 16, fit(v, (W - 2 * M) / 2 - 96, 10, true), { size: 10, bold: true });
    });
    y += 72;
    // marks table
    const cols = [['Subject', M + 10, 'left'], ['Max', 300, 'center'], ['Pass', 350, 'center'], ['Marks', 410, 'center'], ['Grade', 470, 'center'], ['Result', W - M - 10, 'right']];
    pdf.rect(M, y, W - 2 * M, 22, { fill: P });
    cols.forEach(([t, x, a]) => pdf.text(x, y + 15, t, { size: 9.5, bold: true, color: [255, 255, 255], align: a }));
    y += 22;
    c.subjects.forEach((s, i) => {
      if (i % 2) pdf.rect(M, y, W - 2 * M, 20, { fill: [248, 250, 252] });
      const red = s.absent || (s.marks !== null && !s.pass);
      pdf.text(M + 10, y + 14, fit(s.subject, 240, 10), { size: 10 });
      pdf.text(300, y + 14, String(s.maxMarks), { size: 10, align: 'center' });
      pdf.text(350, y + 14, String(s.passMarks), { size: 10, align: 'center', color: [100, 116, 139] });
      pdf.text(410, y + 14, s.absent ? 'AB' : s.marks === null ? '-' : String(s.marks), { size: 10, bold: true, align: 'center', color: red ? [190, 18, 60] : [15, 23, 42] });
      pdf.text(470, y + 14, s.grade || '-', { size: 10, bold: true, align: 'center' });
      pdf.text(W - M - 10, y + 14, s.absent ? 'Absent' : s.marks === null ? '-' : s.pass ? 'Pass' : 'Fail', { size: 9.5, align: 'right', color: red ? [190, 18, 60] : [21, 128, 61] });
      y += 20;
    });
    pdf.rect(M, y, W - 2 * M, 0.8, { fill: P });
    pdf.text(M + 10, y + 16, 'Total', { size: 10.5, bold: true });
    pdf.text(300, y + 16, String(c.max), { size: 10.5, bold: true, align: 'center' });
    pdf.text(410, y + 16, String(c.total), { size: 10.5, bold: true, align: 'center' });
    pdf.text(470, y + 16, c.grade || '-', { size: 10.5, bold: true, align: 'center' });
    y += 32;
    // summary chips
    const chips = [['Percentage', `${c.percentage}%`], ['Grade', c.grade || '-'], ['Result', c.result === 'PASS' ? 'PASS' : c.result === 'FAIL' ? 'FAIL' : 'Incomplete']];
    if (d.showRank && c.rank) chips.push(['Rank', `${c.rank}${outOf ? ' of ' + outOf : ''}`]);
    const cw = (W - 2 * M - (chips.length - 1) * 10) / chips.length;
    chips.forEach(([k, v], i) => {
      const x = M + i * (cw + 10);
      const bad = k === 'Result' && v === 'FAIL';
      pdf.rect(x, y, cw, 44, { fill: bad ? [255, 241, 242] : mix(A, 0.86) });
      pdf.text(x + cw / 2, y + 16, k, { size: 8.5, color: [100, 116, 139], align: 'center' });
      pdf.text(x + cw / 2, y + 34, v, { size: 13, bold: true, color: bad ? [190, 18, 60] : [15, 23, 42], align: 'center' });
    });
    y += 60;
    // remarks
    if (d.showRemarks) {
      const lines = wrapText(c.remark || '', W - 2 * M - 24, 10).slice(0, 4);
      const h = Math.max(54, 30 + lines.length * 14);
      pdf.rect(M, y, W - 2 * M, h, { stroke: mix(P, 0.6) });
      pdf.text(M + 12, y + 16, d.remarksLabel || 'Remarks', { size: 9.5, bold: true, color: P });
      lines.forEach((l, i) => pdf.text(M + 12, y + 32 + i * 14, l, { size: 10 }));
      y += h + 14;
    }
    // grade scale
    if (d.showGradeScale && scale?.length) {
      pdf.text(M, y + 10, 'Grading scale', { size: 8.5, bold: true, color: [100, 116, 139] });
      const txt = scale.map((g, i) => `${g.grade}: ${g.min}${i === 0 ? '-100' : '-' + (scale[i - 1].min - 1)}%`).join('    ');
      wrapText(txt, W - 2 * M, 8.5).slice(0, 2).forEach((l, i) => pdf.text(M, y + 24 + i * 12, l, { size: 8.5, color: [100, 116, 139] }));
      y += 44;
    }
    // signatures at the bottom of the page
    const sigs = (d.signatures || []).filter(Boolean).slice(0, 4);
    const sy = Math.max(y + 30, 760);
    sigs.forEach((s, i) => {
      const w = (W - 2 * M) / sigs.length, x = M + i * w;
      pdf.line(x + 14, sy, x + w - 14, sy, [148, 163, 184]);
      if (s.toLowerCase().includes('parent') && c.parentAcknowledgement) {
        const a = c.parentAcknowledgement;
        let drawn = false;
        if ((a.signatureType === 'DRAWN' || a.signatureType === 'IMAGE') && a.signatureImage) {
          // signature image, kept inside the box above the line (3:1)
          const m = /^data:image\/jpeg;base64,(.+)$/.exec(a.signatureImage);
          const buf = m ? Buffer.from(m[1], 'base64') : null;
          const bw = Math.min(w - 36, 120), bh = bw / 3;
          drawn = !!buf && pdf.image(x + (w - bw) / 2, sy - bh - 3, bw, bh, buf);
        }
        if (!drawn && a.signatureType === 'TYPED' && a.signatureName) {
          pdf.text(x + w / 2, sy - 8, fit(a.signatureName, w - 28, 13), { size: 13, bold: true, color: [30, 58, 138], align: 'center' });
          drawn = true;
        }
        if (!drawn) pdf.text(x + w / 2, sy - 7, 'Acknowledged digitally', { size: 8, bold: true, color: [21, 128, 61], align: 'center' });
        pdf.text(x + w / 2, sy + 13, fit(`${a.parentName} · ${dd(a.signedAt || a.acknowledgedAt)}`, w - 14, 8), { size: 8, color: [71, 85, 105], align: 'center' });
      } else {
        pdf.text(x + w / 2, sy + 13, s, { size: 9, color: [71, 85, 105], align: 'center' });
      }
    });
    if (d.footerNote) pdf.text(W / 2, 818, fit(d.footerNote, W - 2 * M, 8.5), { size: 8.5, color: [148, 163, 184], align: 'center' });
    pdf.rect(0, 834, W, 8, { fill: P });
  });
  return pdf.build();
}
