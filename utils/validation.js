import mongoose from 'mongoose';
import HttpError from './httpError.js';
import { normalizeTime } from './normalize.js';

// Business rules checked on every create and edit (website and mobile app both go through here).
// `data` is what the user sent; for an edit it is merged with the saved record first, so a rule like
// "roll number is unique in the class" still works when only the class OR only the roll number changes.

const PHONE = /^(\+?91[\s-]?)?[6-9]\d{9}$/;            // Indian mobile: 10 digits starting 6-9, optional +91
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;               // 24-hour HH:MM
const ROLL = /^[A-Za-z0-9-]{1,10}$/;

const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const day = (v) => (has(v) ? new Date(v) : null);
const bad = (msg) => { throw new HttpError(400, msg); };
const clash = (msg) => { throw new HttpError(409, msg); };
// academic years: same branch, or a school-wide year (saved without a branch)
const yearBranch = (d) => (has(d.branchId) ? { $or: [{ branchId: d.branchId }, { branchId: null }] } : {});
const phoneOk = (v) => PHONE.test(String(v).replace(/[\s-]/g, '').replace(/^\+91/, '+91'));
const num = (v) => Number(v);

function checkPhone(v, label) { if (has(v) && !phoneOk(v)) bad(`${label} must be a 10-digit mobile number (e.g. 9876543210).`); }
function checkEmail(v, label = 'Email') { if (has(v) && !EMAIL.test(String(v).trim())) bad(`${label} is not a valid email address.`); }
function checkMin(v, min, label) { if (has(v) && !(num(v) >= min)) bad(`${label} must be ${min === 0 ? '0 or more' : `at least ${min}`}.`); }
function checkOrder(from, to, fromLabel, toLabel) {
  const a = day(from), b = day(to);
  if (a && b && b < a) bad(`${toLabel} cannot be before ${fromLabel}.`);
}

/** Another record in the same school (and same branch when given) with these values, ignoring the one being edited. */
async function exists(Model, req, match, id) {
  const f = { schoolId: req.user.schoolId };
  for (const [k, v] of Object.entries(match)) if (v !== undefined) f[k] = v; // skip unknown values (e.g. no branch yet)
  if (id) f._id = { $ne: new mongoose.Types.ObjectId(String(id)) };
  return Model.findOne(f).lean();
}
const ci = (v) => ({ $regex: `^${String(v).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }); // same text, any case

const RULES = {
  students: async (Model, req, d, id) => {
    if (has(d.admissionNo)) {
      const other = await exists(Model, req, { admissionNo: ci(d.admissionNo) }, id);
      if (other) clash(`Admission number ${String(d.admissionNo).trim()} is already used by ${other.name}.`);
    }
    if (has(d.rollNo)) {
      if (!ROLL.test(String(d.rollNo).trim())) bad('Roll number can only have letters and numbers (max 10), e.g. 12.');
      if (!has(d.classId)) bad('Choose the class before giving a roll number.');
      const other = await exists(Model, req, { classId: d.classId, rollNo: ci(d.rollNo), status: { $ne: 'ALUMNI' } }, id);
      if (other) clash(`Roll number ${String(d.rollNo).trim()} is already given to ${other.name} in this class. Each student in a class needs a different roll number.`);
    }
    const dob = day(d.dob);
    if (dob && dob > new Date()) bad('Date of birth cannot be in the future.');
    if (dob && dob.getFullYear() < 1980) bad('Please check the date of birth.');
  },
  teachers: async (Model, req, d, id) => {
    if (has(d.staffId)) {
      const other = await exists(Model, req, { staffId: ci(d.staffId) }, id);
      if (other) clash(`Staff ID ${String(d.staffId).trim()} is already used by ${other.name}.`);
    }
    checkPhone(d.phone, 'Phone'); checkEmail(d.email); checkMin(d.basicSalary, 0, 'Basic salary');
    if (day(d.joiningDate) && day(d.joiningDate) > new Date(Date.now() + 366 * 864e5)) bad('Please check the joining date.');
  },
  parents: async (_M, _r, d) => { checkPhone(d.phone, 'Phone'); checkEmail(d.email); },
  admissions: async (_M, _r, d) => { checkPhone(d.phone, 'Phone'); if (day(d.dob) && day(d.dob) > new Date()) bad('Date of birth cannot be in the future.'); },
  'academic-years': async (Model, req, d, id) => {
    if (day(d.startDate) && day(d.endDate) && day(d.endDate) <= day(d.startDate)) bad('End date must be after the start date.');
    if (day(d.startDate) && day(d.endDate)) {   // the same From and To dates cannot be added twice
      const utc0 = (x) => { const t = new Date(x); t.setUTCHours(0, 0, 0, 0); return t; }, s = utc0(day(d.startDate)), e = utc0(day(d.endDate)), next = (x) => new Date(x.getTime() + 864e5);
      const other = await exists(Model, req, { startDate: { $gte: s, $lt: next(s) }, endDate: { $gte: e, $lt: next(e) }, ...yearBranch(d) }, id);
      if (other) clash(`An academic year with these dates already exists (${other.name || 'same From and To dates'}).`);
    }
    if (has(d.name) && await exists(Model, req, { name: ci(d.name), ...yearBranch(d) }, id)) clash(`Academic year ${String(d.name).trim()} already exists.`);
  },
  classes: async (Model, req, d, id) => {
    checkMin(d.capacity, 1, 'Capacity');
    if (has(d.name) && has(d.academicYearId)) {
      const other = await exists(Model, req, { name: ci(d.name), section: ci(has(d.section) ? d.section : 'A'), academicYearId: d.academicYearId, branchId: d.branchId }, id);
      if (other) clash(`Class ${String(d.name).trim()} - ${has(d.section) ? String(d.section).trim() : 'A'} already exists for this academic year.`);
    }
  },
  subjects: async (Model, req, d, id) => {
    checkMin(d.maxMarks, 1, 'Max marks');
    if (has(d.name)) {
      const other = await exists(Model, req, { name: ci(d.name), classId: has(d.classId) ? d.classId : null, branchId: d.branchId }, id);
      if (other) clash(`Subject ${String(d.name).trim()} already exists${has(d.classId) ? ' for this class' : ''}.`);
    }
  },
  leaves: async (_M, _r, d) => checkOrder(d.fromDate, d.toDate, 'From date', 'To date'),
  exams: async (_M, _r, d) => {
    checkOrder(d.startDate, d.endDate, 'Start date', 'End date');
    for (const [i, s] of (d.schedule || []).entries()) {
      checkMin(s.maxMarks, 1, `Subject row ${i + 1}: max marks`);
      checkMin(s.passMarks, 0, `Subject row ${i + 1}: pass marks`);
      if (has(s.maxMarks) && has(s.passMarks) && num(s.passMarks) > num(s.maxMarks)) bad(`Subject row ${i + 1}: pass marks cannot be more than max marks.`);
    }
    const ids = (d.schedule || []).map((s) => String(s.subjectId || '')).filter(Boolean);
    if (new Set(ids).size !== ids.length) bad('The same subject is added twice in this exam.');
  },
  'fee-structures': async (_M, _r, d) => {
    for (const [i, c] of (d.components || []).entries()) {
      if (!has(c.title)) bad(`Fee component ${i + 1}: title is required.`);
      if (!(num(c.amount) > 0)) bad(`Fee component ${i + 1}: amount must be more than 0.`);
    }
  },
  'fee-invoices': async (_M, _r, d) => {
    if (has(d.amount) && !(num(d.amount) > 0)) bad('Amount must be more than 0.');
    checkMin(d.discount, 0, 'Discount');
    if (has(d.discount) && has(d.amount) && num(d.discount) > num(d.amount)) bad('Discount cannot be more than the amount.');
  },
  timetable: async (Model, req, d, id) => {
    if (has(d.day) && !(Number.isInteger(num(d.day)) && num(d.day) >= 1 && num(d.day) <= 7)) bad('Day must be 1 (Monday) to 7 (Sunday).');
    if (has(d.period) && !(Number.isInteger(num(d.period)) && num(d.period) >= 1 && num(d.period) <= 15)) bad('Period must be a number from 1 to 15.');
    for (const [k, label] of [['startTime', 'Start time'], ['endTime', 'End time']]) if (has(d[k]) && !TIME.test(String(d[k]).trim())) bad(`${label} must look like 09:30 (24-hour).`);
    if (has(d.startTime) && has(d.endTime) && String(d.endTime) <= String(d.startTime)) bad('End time must be after the start time.');
    if (has(d.classId) && has(d.day) && has(d.period)) {
      const other = await exists(Model, req, { classId: d.classId, day: num(d.day), period: num(d.period), branchId: d.branchId }, id);
      if (other) clash(`Period ${d.period} on day ${d.day} is already set for this class.`);
    }
    if (has(d.teacherId) && has(d.day) && has(d.period)) {
      const busy = await exists(Model, req, { teacherId: d.teacherId, day: num(d.day), period: num(d.period), branchId: d.branchId }, id);
      if (busy) clash(`This teacher already has another class in period ${d.period} on day ${d.day}.`);
    }
  },
  'transport-routes': async (_M, _r, d) => { checkPhone(d.driverPhone, 'Driver phone'); checkMin(d.monthlyFee, 0, 'Monthly fee'); },
  inventory: async (Model, req, d, id) => {
    checkMin(d.quantity, 0, 'Quantity'); checkMin(d.minStock, 0, 'Min stock');
    if (has(d.name) && await exists(Model, req, { name: ci(d.name), branchId: d.branchId }, id)) clash(`Item ${String(d.name).trim()} already exists in inventory. Update its quantity instead.`);
  },
  payroll: async (_M, _r, d) => { checkMin(d.allowances, 0, 'Allowances'); checkMin(d.deductions, 0, 'Deductions'); },
  meetings: async (_M, _r, d) => { if (has(d.link) && !/^https?:\/\/\S+$/i.test(String(d.link).trim())) bad('Meeting link must start with http:// or https://'); },
};

/**
 * Runs the rules for one module. For an edit, pass the saved record as `existing`.
 * Returns nothing; throws a friendly 400 / 409 HttpError when something is wrong.
 */
export async function validateRecord(path, Model, req, data, existing = null, branchId = null) {
  for (const k of ['rollNo', 'admissionNo', 'staffId', 'phone', 'email', 'driverPhone', 'name', 'code']) if (typeof data[k] === 'string') data[k] = data[k].trim();
  if (typeof data.email === 'string') data.email = data.email.toLowerCase();
  if (path === 'timetable') {
    // Accept "8.50", "8:50 PM" … and store 24h "HH:MM" (same as normalize.js); older saved values are read the same way.
    for (const k of ['startTime', 'endTime']) {
      if (data[k] === undefined || data[k] === '') continue;
      const t = normalizeTime(data[k]);
      if (t === null) throw new HttpError(400, `${k === 'startTime' ? 'Start' : 'End'} time is not a valid time.`);
      data[k] = t;
    }
  }
  const rule = RULES[path];
  if (!rule) return;
  const merged = { ...(existing || {}), ...data };
  if (path === 'timetable') for (const k of ['startTime', 'endTime']) if (merged[k]) merged[k] = normalizeTime(merged[k]) ?? merged[k];
  if (!has(merged.branchId)) merged.branchId = existing?.branchId || branchId || undefined;
  if (merged.branchId === undefined) delete merged.branchId;
  await rule(Model, req, merged, existing?._id || null);
}
