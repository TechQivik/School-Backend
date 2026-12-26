import { Pdf } from './pdf.js';

const rs = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-');
const cap = (s) => String(s || '').replace(/(^|[\s(\-/])([a-z])/g, (_, p, c) => p + c.toUpperCase());
const INK = [30, 41, 59], MUTED = [100, 116, 139], BLUE = [29, 99, 237], LINE = [226, 232, 240];

export function buildInvoicePdf({ inv, school, student, cls }) {
  const pdf = new Pdf();
  const payable = (inv.amount || 0) - (inv.discount || 0), balance = Math.max(0, payable - (inv.paid || 0));
  const status = inv.status || 'UNPAID';
  // header
  pdf.rect(0, 0, 595, 96, { fill: BLUE });
  pdf.text(40, 46, cap(school?.name || 'School'), { size: 20, bold: true, color: [255, 255, 255] });
  pdf.text(40, 68, [school?.city, school?.state].filter(Boolean).join(', '), { size: 10, color: [219, 234, 254] });
  pdf.text(555, 46, 'FEE INVOICE', { size: 16, bold: true, color: [255, 255, 255], align: 'right' });
  pdf.text(555, 68, `No. INV-${String(inv._id).slice(-8).toUpperCase()}`, { size: 10, color: [219, 234, 254], align: 'right' });
  // meta
  let y = 128;
  const label = (x, t) => pdf.text(x, y, t, { size: 8, bold: true, color: MUTED });
  const value = (x, t, o = {}) => pdf.text(x, y + 15, t, { size: 11, color: INK, ...o });
  label(40, 'BILLED TO'); value(40, cap(student?.name || 'Student'), { bold: true, size: 13 });
  pdf.text(40, y + 32, `Admission no: ${student?.admissionNo || '-'}`, { size: 10, color: MUTED });
  pdf.text(40, y + 47, `Class: ${cls ? `${cap(cls.name)}${cls.section ? (cap(cls.name).length <= 3 ? '' : ' - ') + String(cls.section).toUpperCase() : ''}` : '-'}`, { size: 10, color: MUTED });
  label(330, 'ISSUED ON'); value(330, dt(inv.createdAt));
  label(430, 'DUE DATE'); value(430, dt(inv.dueDate));
  y += 55; label(330, 'STATUS'); value(330, status, { bold: true, color: status === 'PAID' ? [22, 130, 90] : status === 'PARTIAL' ? [194, 113, 12] : [197, 48, 48] });
  // charges table
  y = 232;
  pdf.rect(40, y, 515, 26, { fill: [239, 246, 255] });
  pdf.text(52, y + 17, 'DESCRIPTION', { size: 9, bold: true, color: BLUE }); pdf.text(543, y + 17, 'AMOUNT', { size: 9, bold: true, color: BLUE, align: 'right' });
  y += 26;
  const row = (t, v, o = {}) => { pdf.text(52, y + 20, t, { size: 11, color: o.color || INK, bold: o.bold }); pdf.text(543, y + 20, v, { size: 11, color: o.color || INK, bold: o.bold, align: 'right' }); y += 30; pdf.line(40, y, 555, y, LINE); };
  row(cap(inv.title || 'Fee'), rs(inv.amount));
  if (inv.discount) row('Discount', `- ${rs(inv.discount)}`, { color: [22, 130, 90] });
  row('Total payable', rs(payable), { bold: true });
  row('Paid so far', rs(inv.paid));
  pdf.rect(40, y + 8, 515, 36, { fill: balance ? [254, 242, 242] : [236, 253, 245] });
  pdf.text(52, y + 31, balance ? 'BALANCE DUE' : 'FULLY PAID', { size: 11, bold: true, color: balance ? [197, 48, 48] : [22, 130, 90] });
  pdf.text(543, y + 31, rs(balance), { size: 13, bold: true, color: balance ? [197, 48, 48] : [22, 130, 90], align: 'right' });
  y += 70;
  // payment history
  pdf.text(40, y, 'PAYMENT HISTORY', { size: 9, bold: true, color: MUTED }); y += 10;
  const pays = inv.payments || [];
  if (!pays.length) { pdf.text(40, y + 22, 'No payments received yet.', { size: 10, color: MUTED }); y += 30; }
  else {
    pdf.rect(40, y, 515, 24, { fill: [248, 250, 252] });
    [['DATE', 52], ['RECEIPT NO', 150], ['MODE', 290], ['REFERENCE', 360]].forEach(([t, x]) => pdf.text(x, y + 16, t, { size: 8, bold: true, color: MUTED }));
    pdf.text(543, y + 16, 'AMOUNT', { size: 8, bold: true, color: MUTED, align: 'right' }); y += 24;
    for (const p of pays.slice(0, 14)) {
      pdf.text(52, y + 18, dt(p.paidAt), { size: 10 }); pdf.text(150, y + 18, p.receiptNo || '-', { size: 10 }); pdf.text(290, y + 18, p.mode || '-', { size: 10 });
      pdf.text(360, y + 18, p.ref || '-', { size: 10 }); pdf.text(543, y + 18, rs(p.amount), { size: 10, align: 'right' }); y += 26; pdf.line(40, y, 555, y, LINE);
    }
  }
  pdf.text(297, 800, `Generated on ${dt(new Date())}  |  This is a computer generated invoice.`, { size: 8, color: MUTED, align: 'center' });
  return pdf.build();
}
