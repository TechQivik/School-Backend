// Standard payroll maths (India). All amounts per month, rounded to rupees.
//   Gross = Basic + HRA + DA + other allowances. Loss of pay (LOP) reduces every part in proportion: earned = gross × paid days / month days.
//   PF (employee 12%) on earned Basic + DA, capped at the ₹15,000 wage ceiling — only if PF applies to the staff member.
//   ESI (employee 0.75%) on earned gross when the full gross is ₹21,000 or less — only if ESI applies.
//   Professional tax and TDS are the monthly amounts set on the staff record (they differ by state / by each person's tax).
//   Net = earned − (PF + ESI + PT + TDS + other deductions). Employer PF 12% / ESI 3.25% are shown for information.
export const PF_RATE = 0.12, PF_CEILING = 15000, ESI_RATE = 0.0075, ESI_EMPLOYER = 0.0325, ESI_LIMIT = 21000;
const r = (x) => Math.round(Number(x) || 0);

export function computePay({ basic = 0, hra = 0, da = 0, otherAllowances = 0, lopDays = 0, monthDays = 30, pfApplicable, esiApplicable, professionalTax = 0, tdsMonthly = 0, otherDeductions = 0 }) {
  const days = Math.max(1, monthDays), lop = Math.min(Math.max(0, Number(lopDays) || 0), days);
  const ratio = (days - lop) / days;
  const gross = r(basic) + r(hra) + r(da) + r(otherAllowances);
  const earned = r(gross * ratio);
  const pfWage = Math.min((r(basic) + r(da)) * ratio, PF_CEILING);
  const pf = pfApplicable ? r(pfWage * PF_RATE) : 0;
  const esiOn = esiApplicable && gross > 0 && gross <= ESI_LIMIT;
  const esi = esiOn ? Math.ceil(earned * ESI_RATE) : 0;
  const pt = earned > 0 ? r(professionalTax) : 0, tds = r(tdsMonthly), other = r(otherDeductions);
  const totalDeductions = pf + esi + pt + tds + other;
  return { gross, earned, paidDays: +(days - lop).toFixed(1), pf, esi, pt, tds, otherDeductions: other, totalDeductions,
    net: Math.max(0, earned - totalDeductions), employerPf: pfApplicable ? r(pfWage * PF_RATE) : 0, employerEsi: esiOn ? Math.ceil(earned * ESI_EMPLOYER) : 0 };
}
