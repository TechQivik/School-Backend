// New features (sheet 25 Dec, owner request):
//   UDISE+ / APAAR records + export · DPDP Act 2023 (consent, privacy notice, data copy, requests) · ID cards & hall tickets (AI design)
//   QR + face attendance (gate / class) · standard payroll (payslips, register) · WhatsApp alerts (Meta Cloud API) · AI insights · feature settings
import mongoose from 'mongoose';
import { ClassRoom, Parent, Student, Subject, Teacher } from '../models/academic.models.js';
import { Attendance, Event, Exam, FeeInvoice, Leave, Mark, Notification, Payroll, StudentLocation } from '../models/ops.models.js';
import { Consent, DataRequest, WhatsAppLog } from '../models/extra.models.js';
import School from '../models/School.js';
import User from '../models/User.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { loadFamily } from '../utils/family.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import { qrMatrix, qrSvg, qrToken, readToken } from '../utils/qr.js';
import { computePay } from '../utils/payroll.js';
import { Pdf } from '../utils/pdf.js';
import { xlsxBuffer } from '../utils/xlsx.js';
import { sessionsOf } from '../utils/attendance.js';
import { teacherClassIds } from '../utils/teacherScope.js';
import { whatsappConfigured, whatsappTest } from '../utils/whatsapp.js';
import { generateJson } from '../ai/provider.js';

const oidOk = (id) => mongoose.isValidObjectId(id);
const dmy = (d) => { if (!d) return ''; const x = new Date(d); return Number.isNaN(x.getTime()) ? '' : `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}/${x.getUTCFullYear()}`; };
const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const timeText = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const classLabel = (c) => (c ? `${c.name}${c.section ? ' - ' + c.section : ''}` : '');
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const money = (n) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

// ============================================================ government records (UDISE+ / APAAR)
/** Student create / update: APAAR 12 digits, PEN 11 digits, Aadhaar only last 4, APAAR unique in the school. */
export async function checkGovIds(req, data, existing = null) {
  const digits = (k, n, label) => {
    if (!(k in data)) return;
    data[k] = String(data[k] ?? '').replace(/\s|-/g, '');
    if (data[k] && !new RegExp(`^\\d{${n}}$`).test(data[k])) throw new HttpError(400, `${label} must be ${n} digits.`);
  };
  digits('apaarId', 12, 'APAAR ID'); digits('penNo', 11, 'PEN (UDISE+ student number)'); digits('aadhaarLast4', 4, 'Aadhaar (last 4 digits)');
  if (data.apaarId) {
    const dup = await Student.findOne({ schoolId: req.user.schoolId, apaarId: data.apaarId, ...(existing ? { _id: { $ne: existing._id } } : {}) }).select('name').lean();
    if (dup) throw new HttpError(409, `APAAR ID ${data.apaarId} is already used by ${dup.name}.`);
  }
  if ('socialCategory' in data && data.socialCategory && !['GENERAL', 'SC', 'ST', 'OBC', 'EWS'].includes(data.socialCategory)) throw new HttpError(400, 'Choose a valid social category.');
}

async function udiseRows(req) {
  const q = { schoolId: req.user.schoolId, status: 'ACTIVE' };
  if (oidOk(req.query.classId)) q.classId = req.query.classId;
  const [students, classes, school] = await Promise.all([
    Student.find(q).sort({ classId: 1, rollNo: 1, name: 1 }).lean(),
    ClassRoom.find({ schoolId: req.user.schoolId }).select('name section').lean(),
    School.findById(req.user.schoolId).select('udiseCode name').lean(),
  ]);
  const cls = new Map(classes.map((c) => [String(c._id), c]));
  return { school, students, cls };
}
const UDISE_HEAD = ['Sl No', 'UDISE Code', 'Student Name', 'Gender', 'Date of Birth (DD/MM/YYYY)', "Mother's Name", "Father's Name", "Guardian's Name", 'Aadhaar (masked)', 'Mobile Number',
  'Address', 'Social Category', 'Religion', 'Mother Tongue', 'Minority (Y/N)', 'BPL (Y/N)', 'CWSN (Y/N)', 'Type of Disability', 'Nationality', 'Blood Group', 'Class', 'Section',
  'Roll No', 'Admission No', 'Date of Admission (DD/MM/YYYY)', 'Previous School', 'PEN', 'APAAR ID'];
const yn = (v) => (v === true ? 'Y' : v === false ? 'N' : '');

/** UDISE+ student data in the SDMS column order (CSV opens in Excel; upload / copy into the UDISE+ portal). */
export const udiseExport = asyncHandler(async (req, res) => {
  const { school, students, cls } = await udiseRows(req);
  const lines = [UDISE_HEAD.map(csvCell).join(',')];
  students.forEach((s, i) => {
    const c = cls.get(String(s.classId));
    lines.push([i + 1, school?.udiseCode || '', s.name, { MALE: 'Male', FEMALE: 'Female', OTHER: 'Transgender' }[s.gender] || '', dmy(s.dob), s.motherName || '', s.fatherName || s.parentName || '', s.guardianName || '',
      s.aadhaarLast4 ? `XXXX-XXXX-${s.aadhaarLast4}` : '', s.parentPhone || '', s.address || '', s.socialCategory || '', s.religion || '', s.motherTongue || '', yn(s.minority), yn(s.bpl), yn(s.cwsn), s.disabilityType || '',
      s.nationality || 'Indian', s.bloodGroup || '', c?.name || '', c?.section || '', s.rollNo || '', s.admissionNo, dmy(s.admissionDate || s.createdAt), s.previousSchool || '', s.penNo || '', s.apaarId || ''].map(csvCell).join(','));
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="udise-plus-students-${istDay()}.csv"`);
  res.send('\ufeff' + lines.join('\r\n'));
});

/** How complete the government records are: missing APAAR / PEN / mother's name / category … per class. */
export const udiseCheck = asyncHandler(async (req, res) => {
  const { school, students, cls } = await udiseRows(req);
  const need = [['apaarId', 'APAAR ID'], ['penNo', 'PEN'], ['motherName', "Mother's name"], ['dob', 'Date of birth'], ['gender', 'Gender'], ['socialCategory', 'Social category'], ['aadhaarLast4', 'Aadhaar last 4']];
  const missing = Object.fromEntries(need.map(([k]) => [k, 0]));
  const byClass = new Map();
  const list = [];
  for (const s of students) {
    const miss = need.filter(([k]) => !s[k]).map(([, l]) => l);
    for (const [k] of need) if (!s[k]) missing[k]++;
    const key = String(s.classId); const row = byClass.get(key) || { className: classLabel(cls.get(key)), total: 0, complete: 0 };
    row.total++; if (!miss.length) row.complete++; byClass.set(key, row);
    if (miss.length) list.push({ studentId: s._id, name: s.name, admissionNo: s.admissionNo, className: classLabel(cls.get(key)), missing: miss });
  }
  res.json({ success: true, data: { udiseCode: school?.udiseCode || '', total: students.length, complete: students.length - list.length,
    missing: need.map(([k, l]) => ({ field: k, label: l, count: missing[k] })), classes: [...byClass.values()], students: list.slice(0, 500) } });
});

// ============================================================ feature settings (school admin)
export const getFeatureSettings = asyncHandler(async (req, res) => {
  const s = await School.findById(req.user.schoolId).select('code name udiseCode onlineAdmission privacy whatsapp idCardDesign').lean();
  res.json({ success: true, data: { code: s.code, udiseCode: s.udiseCode || '', onlineAdmission: { enabled: !!s.onlineAdmission?.enabled, note: s.onlineAdmission?.note || '', classes: s.onlineAdmission?.classes || [] },
    privacy: { contactName: '', contactEmail: '', contactPhone: '', retentionYears: 3, extraText: '', version: '1.0', ...(s.privacy || {}) },
    whatsapp: { enabled: false, template: 'school_alert', language: 'en', events: ['ATTENDANCE', 'FEE_INVOICE', 'FEE_DUE', 'TRANSPORT', 'RESULTS', 'NOTICE'], dailyLimit: 1000, ...(s.whatsapp || {}), serverReady: whatsappConfigured() } } });
});
export const saveFeatureSettings = asyncHandler(async (req, res) => {
  const b = req.body || {}, set = {};
  if ('udiseCode' in b) { const c = String(b.udiseCode || '').replace(/\D/g, ''); if (c && c.length !== 11) throw new HttpError(400, 'UDISE code must be 11 digits.'); set.udiseCode = c; }
  if (b.onlineAdmission) {
    const s = await School.findById(req.user.schoolId).select('onlineAdmission').lean();
    set.onlineAdmission = { ...(s?.onlineAdmission || {}), enabled: !!b.onlineAdmission.enabled, note: String(b.onlineAdmission.note || '').slice(0, 1000),
      classes: (Array.isArray(b.onlineAdmission.classes) ? b.onlineAdmission.classes : []).map(String).slice(0, 40) };
  }
  if (b.privacy) {
    const p = b.privacy, s = await School.findById(req.user.schoolId).select('privacy').lean();
    const years = Number(p.retentionYears ?? 3); if (!(years >= 1 && years <= 20)) throw new HttpError(400, 'Keep data for 1 to 20 years.');
    const changedText = String(p.extraText || '') !== String(s?.privacy?.extraText || '') || years !== (s?.privacy?.retentionYears ?? 3);
    // a changed notice is a new version: parents are asked to accept it again
    const version = changedText ? (Math.round((parseFloat(s?.privacy?.version || '1.0') + 0.1) * 10) / 10).toFixed(1) : (s?.privacy?.version || '1.0');
    set.privacy = { contactName: String(p.contactName || '').slice(0, 100), contactEmail: String(p.contactEmail || '').slice(0, 120), contactPhone: String(p.contactPhone || '').slice(0, 20),
      retentionYears: years, extraText: String(p.extraText || '').slice(0, 4000), version };
  }
  if (b.whatsapp) {
    const w = b.whatsapp, ev = ['ATTENDANCE', 'FEE_INVOICE', 'FEE_DUE', 'TRANSPORT', 'RESULTS', 'NOTICE', 'HOMEWORK', 'LEAVE'];
    const limit = Number(w.dailyLimit ?? 1000); if (!(limit >= 0 && limit <= 100000)) throw new HttpError(400, 'Daily limit must be 0 – 100000.');
    if (w.template && !/^[a-z0-9_]{1,512}$/.test(w.template)) throw new HttpError(400, 'Template name: small letters, numbers and _ only (as in Meta).');
    set.whatsapp = { enabled: !!w.enabled, template: w.template || 'school_alert', language: String(w.language || 'en').slice(0, 10), events: (w.events || []).filter((e) => ev.includes(e)), dailyLimit: limit };
  }
  await School.updateOne({ _id: req.user.schoolId }, { $set: set });
  res.json({ success: true, message: 'Settings saved.' });
});

// ============================================================ DPDP Act 2023
const PURPOSES = ['Running the school: admission, attendance, academics, exams, fees and certificates',
  'Messages to parents: notices, alerts and chat (app, SMS / WhatsApp if switched on)', 'Child safety: school bus tracking and gate attendance',
  'Government records required by law (UDISE+, APAAR)'];
function policyText(school) {
  const p = school.privacy || {};
  return [
    `Privacy notice – ${school.name} (version ${p.version || '1.0'})`,
    `This notice explains how ${school.name} ("the school") uses personal data of students and parents in this app, under the Digital Personal Data Protection Act, 2023.`,
    'What we collect: student name, class, photo, date of birth, gender, parent name and mobile number, address, attendance, marks, fees, health details you share (blood group), government IDs (APAAR, PEN, last 4 digits of Aadhaar), home location if you add it, and messages in the app. For face attendance, only a set of numbers made from the profile photo is kept, not a separate face photo.',
    `Why we use it: ${PURPOSES.join('; ')}.`,
    "Children's data: data of a child is processed with the verifiable consent of the parent or guardian. We do not track, profile or show advertisements to children.",
    'Who sees it: only the school staff who need it, and you. Technical service providers (cloud hosting, notifications, maps, WhatsApp) process data only for the school. We do not sell data.',
    `How long: while the student studies here and ${p.retentionYears || 3} year(s) after leaving, then it is deleted, except records the law requires us to keep (e.g. admission register, transfer certificate).`,
    'Your rights: get a copy of your data, ask to correct it, ask to delete it, withdraw consent, and nominate another person. Use "Privacy & my data" in the app.',
    `Grievance contact: ${p.contactName || 'School office'}${p.contactEmail ? ', ' + p.contactEmail : ''}${p.contactPhone ? ', ' + p.contactPhone : ''}. If not resolved, you may complain to the Data Protection Board of India.`,
    p.extraText || '',
  ].filter(Boolean).join('\n\n');
}
export const privacyPolicy = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('name privacy').lean();
  res.json({ success: true, data: { version: school.privacy?.version || '1.0', text: policyText(school), purposes: PURPOSES } });
});
export const publicPrivacyPolicy = asyncHandler(async (req, res) => {
  const school = await School.findOne({ code: String(req.params.code || '').toUpperCase() }).select('name privacy').lean();
  if (!school) throw new HttpError(404, 'School not found.');
  res.json({ success: true, data: { schoolName: school.name, version: school.privacy?.version || '1.0', text: policyText(school) } });
});
/** Parent / student: has the current notice been accepted? */
export const consentStatus = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('name privacy').lean();
  const version = school.privacy?.version || '1.0';
  const last = await Consent.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).sort({ acceptedAt: -1 }).lean();
  const ok = !!last && last.version === version && !last.withdrawnAt;
  res.json({ success: true, data: { required: ['PARENT', 'STUDENT'].includes(req.user.role) && !ok, version, acceptedAt: ok ? last.acceptedAt : null, text: policyText(school), purposes: PURPOSES } });
});
export const acceptConsent = asyncHandler(async (req, res) => {
  if (req.body?.accepted !== true) throw new HttpError(400, 'Please tick "I agree" to continue.');
  const school = await School.findById(req.user.schoolId).select('privacy').lean();
  const family = await loadFamily(req).catch(() => null);
  await Consent.create({ schoolId: req.user.schoolId, branchId: req.user.branchId, userId: req.user._id, studentIds: family?.studentIds || [], version: school.privacy?.version || '1.0',
    purposes: PURPOSES, ip: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim(), channel: String(req.body?.channel || 'APP').slice(0, 10) });
  res.json({ success: true, message: 'Thank you. Your consent is recorded.' });
});
export const withdrawConsent = asyncHandler(async (req, res) => {
  await Consent.updateMany({ schoolId: req.user.schoolId, userId: req.user._id, withdrawnAt: null }, { $set: { withdrawnAt: new Date() } });
  await DataRequest.create({ schoolId: req.user.schoolId, branchId: req.user.branchId, userId: req.user._id, userName: req.user.name, type: 'DELETION', details: 'Consent withdrawn in the app. Please contact the parent about what can be deleted.' });
  res.json({ success: true, message: 'Consent withdrawn. The school will contact you; data the law requires is kept.' });
});
/** Parent: a copy of the family's data (JSON). */
export const myData = asyncHandler(async (req, res) => {
  const family = await loadFamily(req);
  if (!family) throw new HttpError(403, 'Only parents and students can download their data here.');
  const ids = family.studentIds || [];
  const [students, invoices, marks, locs, consents, att] = await Promise.all([
    Student.find({ schoolId: req.user.schoolId, _id: { $in: ids } }).select('-faceDescriptor').lean(),
    FeeInvoice.find({ schoolId: req.user.schoolId, studentId: { $in: ids } }).select('title amount discount paid status dueDate payments.amount payments.mode payments.paidAt payments.receiptNo').lean(),
    Mark.find({ schoolId: req.user.schoolId, studentId: { $in: ids } }).select('examId subjectId marks absent studentId').lean(),
    StudentLocation.find({ schoolId: req.user.schoolId, studentId: { $in: ids } }).select('studentId address lat lng status').lean(),
    Consent.find({ schoolId: req.user.schoolId, userId: req.user._id }).select('version acceptedAt withdrawnAt').lean(),
    Attendance.find({ schoolId: req.user.schoolId, type: 'STUDENT', 'records.personId': { $in: ids.map((x) => new mongoose.Types.ObjectId(String(x))) }, date: { $gte: new Date(Date.now() - 400 * 864e5) } }).select('date records').lean(),
  ]);
  const attendance = students.map((s) => {
    const rows = att.map((d) => ({ date: istDay(new Date(d.date)), rec: (d.records || []).find((r) => String(r.personId) === String(s._id)) })).filter((x) => x.rec);
    return { studentId: s._id, days: rows.map((x) => ({ date: x.date, status: x.rec.status })) };
  });
  await DataRequest.create({ schoolId: req.user.schoolId, branchId: req.user.branchId, userId: req.user._id, userName: req.user.name, type: 'EXPORT', details: 'Downloaded from the app', status: 'DONE', closedAt: new Date() });
  res.setHeader('Content-Disposition', `attachment; filename="my-school-data-${istDay()}.json"`);
  res.json({ exportedAt: new Date(), user: { name: req.user.name, email: req.user.email, role: req.user.role }, students, attendance, feeInvoices: invoices, marks, homeLocations: locs, consents });
});
export const createDataRequest = asyncHandler(async (req, res) => {
  const type = String(req.body?.type || '');
  if (!['CORRECTION', 'DELETION'].includes(type)) throw new HttpError(400, 'Choose correction or deletion.');
  const details = String(req.body?.details || '').trim();
  if (details.length < 5) throw new HttpError(400, 'Please write what should be corrected or deleted.');
  const row = await DataRequest.create({ schoolId: req.user.schoolId, branchId: req.user.branchId, userId: req.user._id, userName: req.user.name, type, details: details.slice(0, 2000) });
  const admins = await User.find({ schoolId: req.user.schoolId, role: { $in: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] }, isActive: { $ne: false } }).select('_id').lean();
  if (admins.length) await Notification.create({ schoolId: req.user.schoolId, branchId: req.user.branchId, title: `Data ${type === 'DELETION' ? 'deletion' : 'correction'} request`, body: `${req.user.name}: ${details.slice(0, 200)}`,
    audience: 'TARGETED', recipientUserIds: admins.map((a) => a._id), fromDate: new Date(), toDate: new Date(Date.now() + 7 * 864e5), source: 'NOTICE', createdBy: req.user._id }).catch(() => {});
  res.status(201).json({ success: true, message: 'Request sent to the school. You will get a reply in the app.', data: { request: row } });
});
export const listDataRequests = asyncHandler(async (req, res) => {
  const q = { schoolId: req.user.schoolId, ...(isSchoolAdminRole(req.user) ? {} : { userId: req.user._id }) };
  if (req.query.status) q.status = req.query.status;
  const items = await DataRequest.find(q).sort({ createdAt: -1 }).limit(300).lean();
  res.json({ success: true, data: { items } });
});
export const updateDataRequest = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.id)) throw new HttpError(404, 'Request not found.');
  const status = String(req.body?.status || '');
  if (!['OPEN', 'IN_PROGRESS', 'DONE', 'REJECTED'].includes(status)) throw new HttpError(400, 'Choose a status.');
  const row = await DataRequest.findOneAndUpdate({ _id: req.params.id, schoolId: req.user.schoolId },
    { $set: { status, response: String(req.body?.response || '').slice(0, 2000), ...(['DONE', 'REJECTED'].includes(status) ? { closedAt: new Date(), closedBy: req.user._id } : {}) } }, { new: true }).lean();
  if (!row) throw new HttpError(404, 'Request not found.');
  if (['DONE', 'REJECTED'].includes(status)) await Notification.create({ schoolId: req.user.schoolId, branchId: row.branchId, title: `Your data request: ${status === 'DONE' ? 'completed' : 'not possible'}`,
    body: row.response || (status === 'DONE' ? 'The school has completed your request.' : 'The school could not complete your request.'), audience: 'TARGETED', recipientUserIds: [row.userId],
    fromDate: new Date(), toDate: new Date(Date.now() + 7 * 864e5), source: 'NOTICE', createdBy: req.user._id }).catch(() => {});
  res.json({ success: true, message: 'Request updated.', data: { request: row } });
});

// ============================================================ ID cards & hall tickets
const DEFAULT_DESIGN = { theme: 'classic', primary: '#1447e6', accent: '#f59e0b', layout: 'vertical', tagline: '', fields: ['class', 'rollNo', 'dob', 'bloodGroup', 'parent', 'phone', 'address'], validTill: '' };
async function schoolHead(schoolId) {
  const s = await School.findById(schoolId).select('name code address city state phone email logoUrl branding idCardDesign').lean();
  return { name: s.name, code: s.code, address: [s.address, s.city, s.state].filter(Boolean).join(', '), phone: s.phone || '', email: s.email || '', logoUrl: s.logoUrl || s.branding?.logoUrl || '',
    design: { ...DEFAULT_DESIGN, ...(s.idCardDesign || {}) } };
}
function studentCard(schoolId, s, c) {
  const code = qrToken(schoolId, 'S', String(s._id));
  return { _id: s._id, kind: 'STUDENT', name: s.name, idNo: s.admissionNo, className: classLabel(c), rollNo: s.rollNo || '', dob: s.dob || null, bloodGroup: s.bloodGroup || '',
    parent: s.fatherName || s.parentName || '', phone: s.parentPhone || '', address: s.address || '', photoUrl: s.photoUrl || '', apaarId: s.apaarId || '', qr: qrSvg(code), code };
}
function staffCard(schoolId, t) {
  const code = qrToken(schoolId, 'T', String(t._id));
  return { _id: t._id, kind: 'STAFF', name: t.name, idNo: t.staffId, role: t.staffCategory === 'OFFICE_STAFF' ? 'Office staff' : 'Teacher', qualification: t.qualification || '', phone: t.phone || '',
    bloodGroup: t.bloodGroup || '', photoUrl: t.photoUrl || '', qr: qrSvg(code), code };
}
/** Cards for printing: ?type=STUDENT&classId= | &ids=a,b | ?type=STAFF */
export const idCards = asyncHandler(async (req, res) => {
  const type = req.query.type === 'STAFF' ? 'STAFF' : 'STUDENT';
  const head = await schoolHead(req.user.schoolId);
  const ids = String(req.query.ids || '').split(',').filter(oidOk);
  let items;
  if (type === 'STUDENT') {
    const q = { schoolId: req.user.schoolId, status: 'ACTIVE' };
    if (ids.length) q._id = { $in: ids }; else if (oidOk(req.query.classId)) q.classId = req.query.classId; else throw new HttpError(400, 'Choose a class.');
    const students = await Student.find(q).sort({ rollNo: 1, name: 1 }).limit(400).lean();
    const cls = new Map((await ClassRoom.find({ _id: { $in: students.map((s) => s.classId) } }).select('name section').lean()).map((c) => [String(c._id), c]));
    items = students.map((s) => studentCard(req.user.schoolId, s, cls.get(String(s.classId))));
  } else {
    const q = { schoolId: req.user.schoolId, employmentStatus: { $ne: 'RELIEVED' }, ...(ids.length ? { _id: { $in: ids } } : {}) };
    items = (await Teacher.find(q).sort({ name: 1 }).limit(400).lean()).map((t) => staffCard(req.user.schoolId, t));
  }
  res.json({ success: true, data: { school: head, type, items } });
});
export const saveCardDesign = asyncHandler(async (req, res) => {
  const d = req.body?.design || {}, hex = (x, f) => (/^#[0-9a-f]{6}$/i.test(String(x || '')) ? x : f);
  const design = { theme: ['classic', 'modern', 'minimal', 'bold'].includes(d.theme) ? d.theme : 'classic', primary: hex(d.primary, '#1447e6'), accent: hex(d.accent, '#f59e0b'),
    layout: d.layout === 'horizontal' ? 'horizontal' : 'vertical', tagline: String(d.tagline || '').slice(0, 60), validTill: String(d.validTill || '').slice(0, 20),
    fields: (Array.isArray(d.fields) ? d.fields : DEFAULT_DESIGN.fields).filter((f) => ['class', 'rollNo', 'dob', 'bloodGroup', 'parent', 'phone', 'address', 'apaar'].includes(f)) };
  await School.updateOne({ _id: req.user.schoolId }, { $set: { idCardDesign: design } });
  res.json({ success: true, message: 'Design saved.', data: { design } });
});
/** AI suggests 3 ID card designs from the school's name and a wish ("traditional blue", "modern for a CBSE school" …). Falls back to ready designs. */
export const aiCardDesign = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('name board').lean();
  const wish = String(req.body?.prompt || '').slice(0, 300);
  const fallback = [
    { name: 'Classic blue', theme: 'classic', primary: '#1447e6', accent: '#f59e0b', layout: 'vertical', tagline: 'Learn · Grow · Lead', why: 'Trusted school colours with a gold accent; photo and QR easy to see.' },
    { name: 'Modern green', theme: 'modern', primary: '#047857', accent: '#22c55e', layout: 'horizontal', tagline: 'Knowledge is power', why: 'Wide card with a curved band; fits lanyards sideways.' },
    { name: 'Royal maroon', theme: 'bold', primary: '#7f1d1d', accent: '#eab308', layout: 'vertical', tagline: 'Excellence in education', why: 'Strong, formal look for senior classes.' },
  ];
  let out = null;
  try {
    out = await generateJson([
      { role: 'system', content: 'You design printable school ID cards (CR80 card, 54×86 mm). Suggest exactly 3 different designs. Colours must be dark enough for white text on the primary colour (contrast 4.5:1) and print well. Taglines: short, positive, suitable for an Indian school, max 5 words. theme is one of classic, modern, minimal, bold. layout is vertical or horizontal.' },
      { role: 'user', content: `School: ${school?.name || 'School'}${school?.board ? ` (${school.board})` : ''}. Wish: ${wish || 'a professional, friendly look'}.` },
    ], { type: 'object', properties: { designs: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, theme: { type: 'string' }, primary: { type: 'string' }, accent: { type: 'string' }, layout: { type: 'string' }, tagline: { type: 'string' }, why: { type: 'string' } }, required: ['name', 'theme', 'primary', 'accent', 'layout', 'tagline', 'why'] } } }, required: ['designs'] },
    { maxTokens: 700, check: (o) => Array.isArray(o?.designs) && o.designs.length >= 2 });
  } catch { out = null; }
  const ok = (d) => /^#[0-9a-f]{6}$/i.test(d.primary) && /^#[0-9a-f]{6}$/i.test(d.accent);
  const designs = (out?.designs || []).filter(ok).slice(0, 3).map((d) => ({ ...d, theme: ['classic', 'modern', 'minimal', 'bold'].includes(d.theme) ? d.theme : 'classic', layout: d.layout === 'horizontal' ? 'horizontal' : 'vertical', tagline: String(d.tagline || '').slice(0, 60) }));
  res.json({ success: true, data: { designs: designs.length >= 2 ? designs : fallback, ai: designs.length >= 2 } });
});
/** Hall tickets: ?examId=&classId= -> exam timetable + one ticket per student (photo, roll no, QR). */
export const hallTickets = asyncHandler(async (req, res) => {
  if (!oidOk(req.query.examId)) throw new HttpError(400, 'Choose an exam.');
  const exam = await Exam.findOne({ _id: req.query.examId, schoolId: req.user.schoolId }).lean();
  if (!exam) throw new HttpError(404, 'Exam not found.');
  const classIds = (exam.classIds?.length ? exam.classIds : [exam.classId]).map(String);
  const classId = oidOk(req.query.classId) && classIds.includes(String(req.query.classId)) ? req.query.classId : null;
  const [students, classes, subjects, head] = await Promise.all([
    Student.find({ schoolId: req.user.schoolId, classId: { $in: classId ? [classId] : classIds }, status: 'ACTIVE' }).sort({ classId: 1, rollNo: 1, name: 1 }).limit(600).lean(),
    ClassRoom.find({ _id: { $in: classIds } }).select('name section').lean(),
    Subject.find({ _id: { $in: (exam.schedule || []).map((r) => r.subjectId).filter(Boolean) } }).select('name').lean(),
    schoolHead(req.user.schoolId),
  ]);
  const cls = new Map(classes.map((c) => [String(c._id), c])), sub = new Map(subjects.map((s) => [String(s._id), s.name]));
  const schedule = (exam.schedule || []).filter((r) => r.subjectId).sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0))
    .map((r) => ({ subject: sub.get(String(r.subjectId)) || 'Subject', date: r.date, startTime: r.startTime || '', endTime: r.endTime || '', maxMarks: r.maxMarks ?? null }));
  res.json({ success: true, data: { school: head, exam: { _id: exam._id, name: exam.name, term: exam.term || '', startDate: exam.startDate, endDate: exam.endDate }, schedule,
    instructions: ['Bring this hall ticket to every exam.', 'Reach the exam hall 15 minutes before the start time.', 'Mobile phones and smart watches are not allowed.', 'Write your roll number on the answer sheet.'],
    items: students.map((s) => studentCard(req.user.schoolId, s, cls.get(String(s.classId)))) } });
});
/** App: the signed-in person's own digital ID card(s) (parent: each child; staff: own). */
export const myIdCards = asyncHandler(async (req, res) => {
  const head = await schoolHead(req.user.schoolId);
  let items = [];
  if (['PARENT', 'STUDENT'].includes(req.user.role)) {
    const family = await loadFamily(req);
    const students = await Student.find({ schoolId: req.user.schoolId, _id: { $in: family?.studentIds || [] }, status: 'ACTIVE' }).lean();
    const cls = new Map((await ClassRoom.find({ _id: { $in: students.map((s) => s.classId) } }).select('name section').lean()).map((c) => [String(c._id), c]));
    items = students.map((s) => studentCard(req.user.schoolId, s, cls.get(String(s.classId))));
  } else {
    const t = await Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).lean();
    if (t) items = [staffCard(req.user.schoolId, t)];
  }
  res.json({ success: true, data: { school: head, items } });
});

// ============================================================ QR + face attendance
async function personOf(req, code) {
  const t = readToken(req.user.schoolId, code);
  if (!t) throw new HttpError(400, 'This QR code is not from this school\'s ID card.');
  if (t.kind === 'S') {
    const s = await Student.findOne({ _id: t.id, schoolId: req.user.schoolId }).select('name admissionNo classId branchId photoUrl status parentIds userId').lean();
    if (!s || s.status !== 'ACTIVE') throw new HttpError(404, 'Student not found or not active.');
    const c = await ClassRoom.findById(s.classId).select('name section').lean();
    return { kind: 'STUDENT', person: { _id: s._id, name: s.name, idNo: s.admissionNo, classId: s.classId, className: classLabel(c), branchId: s.branchId, photoUrl: s.photoUrl || '' }, raw: s };
  }
  const tch = await Teacher.findOne({ _id: t.id, schoolId: req.user.schoolId }).select('name staffId branchId photoUrl employmentStatus userId').lean();
  if (!tch || tch.employmentStatus === 'RELIEVED') throw new HttpError(404, 'Staff member not found.');
  return { kind: 'STAFF', person: { _id: tch._id, name: tch.name, idNo: tch.staffId, branchId: tch.branchId, photoUrl: tch.photoUrl || '' }, raw: tch };
}
/** Class QR attendance: the teacher's phone reads the card; the app collects the class and saves it with /attendance/mark. */
export const resolveCode = asyncHandler(async (req, res) => {
  const { kind, person } = await personOf(req, req.body?.code);
  res.json({ success: true, data: { kind, person } });
});
/** Marks a student / staff member present for today at the gate and tells the parents ("reached school at 8:42 am"). how = 'Gate QR' | 'Face'. */
async function markAtGate(req, kind, person, raw, how) {
  const today = istDay(), date = new Date(`${today}T00:00:00.000Z`);
  const key = { schoolId: req.user.schoolId, branchId: person.branchId, type: kind, date, classId: kind === 'STUDENT' ? person.classId : null };
  const sheet = await Attendance.findOne(key).lean();
  const prev = (sheet?.records || []).find((r) => String(r.personId) === String(person._id));
  if (prev && sessionsOf(prev).fn) return 'ALREADY';
  const rec = { personId: new mongoose.Types.ObjectId(String(person._id)), forenoon: 'PRESENT', afternoon: 'PRESENT', status: 'PRESENT', remark: `${how} ${timeText(new Date())}` };
  const records = [...(sheet?.records || []).filter((r) => String(r.personId) !== String(person._id)), rec];
  const entry = { at: new Date(), byId: req.user._id, byName: req.user.name || '', action: sheet ? 'UPDATED' : 'CREATED', changes: [{ personId: rec.personId, name: person.name, from: prev ? prev.status : '', to: `PRESENT (${how.toLowerCase()})` }] };
  await Attendance.findOneAndUpdate(key, { $set: { records, updatedBy: req.user._id, history: [...(sheet?.history || []), entry].slice(-50) }, ...(sheet ? {} : { $setOnInsert: { createdBy: req.user._id } }) }, { upsert: true, new: true });
  if (kind === 'STUDENT') {
    const parents = await Parent.find({ schoolId: req.user.schoolId, _id: { $in: raw.parentIds || [] }, userId: { $ne: null } }).select('userId').lean();
    const users = [...parents.map((p) => p.userId), raw.userId].filter(Boolean);
    if (users.length) await Notification.create({ schoolId: req.user.schoolId, branchId: person.branchId, title: `${person.name} reached school`, body: `${person.name} entered the school at ${timeText(new Date())} (${how === 'Face' ? 'face check-in' : 'ID card scanned'}).`,
      audience: 'TARGETED', recipientUserIds: users, fromDate: new Date(), toDate: new Date(Date.now() + 864e5), source: 'ATTENDANCE', reminderKey: `gate:${person._id}:${today}`, createdBy: req.user._id }).catch(() => {});
  }
  return 'MARKED';
}
/** Gate: one scan marks the student / staff present for today and tells the parents ("reached school at 8:42 am"). */
export const gateScan = asyncHandler(async (req, res) => {
  const { kind, person, raw } = await personOf(req, req.body?.code);
  const status = await markAtGate(req, kind, person, raw, 'Gate QR');
  res.json({ success: true, message: status === 'ALREADY' ? `${person.name} is already marked present today.` : `${person.name} marked present.`, data: { kind, person, status } });
});
/** Gate face check-in: the phone matched a face; mark that student / staff member present for today. */
export const faceCheckin = asyncHandler(async (req, res) => {
  const kind = req.body?.kind === 'STAFF' ? 'STAFF' : 'STUDENT', id = req.body?.id;
  if (!oidOk(id)) throw new HttpError(400, 'Choose a person.');
  let person, raw;
  if (kind === 'STUDENT') {
    raw = await Student.findOne({ _id: id, schoolId: req.user.schoolId, status: 'ACTIVE' }).select('name admissionNo classId branchId photoUrl parentIds userId').lean();
    if (!raw) throw new HttpError(404, 'Student not found or not active.');
    const c = await ClassRoom.findById(raw.classId).select('name section').lean();
    person = { _id: raw._id, name: raw.name, idNo: raw.admissionNo, classId: raw.classId, className: classLabel(c), branchId: raw.branchId, photoUrl: raw.photoUrl || '' };
  } else {
    raw = await Teacher.findOne({ _id: id, schoolId: req.user.schoolId, employmentStatus: { $ne: 'RELIEVED' } }).select('name staffId branchId photoUrl').lean();
    if (!raw) throw new HttpError(404, 'Staff member not found.');
    person = { _id: raw._id, name: raw.name, idNo: raw.staffId, branchId: raw.branchId, photoUrl: raw.photoUrl || '' };
  }
  const status = await markAtGate(req, kind, person, raw, 'Face');
  res.json({ success: true, message: status === 'ALREADY' ? `${person.name} is already present today.` : `${person.name} marked present.`, data: { kind, person, status } });
});
const validDescriptor = (d) => Array.isArray(d) && d.length === 128 && d.every((x) => Number.isFinite(+x) && Math.abs(+x) < 5);
const round = (d) => d.map((x) => +(+x).toFixed(5));
/** The saved face samples of a person (old records have one faceDescriptor only). */
const samplesOf = (p) => (Array.isArray(p.faceDescriptors) && p.faceDescriptors.filter(validDescriptor).length ? p.faceDescriptors.filter(validDescriptor) : validDescriptor(p.faceDescriptor) ? [p.faceDescriptor] : []);
const faceRow = (p, extra = {}) => { const d = samplesOf(p); return { _id: p._id, name: p.name, hasPhoto: !!p.photoUrl, photoUrl: p.photoUrl || '', descriptors: d, descriptor: d[0] || null, samples: d.length, ...extra }; };
/** Save the face samples (made on the phone) for a student or staff member: { descriptors: [[128 numbers] × 1–5] } (or the older { descriptor }). */
export const saveFace = asyncHandler(async (req, res) => {
  const isStaff = req.params.kind === 'staff', Model = isStaff ? Teacher : Student;
  if (!oidOk(req.params.id)) throw new HttpError(404, 'Not found.');
  if (isStaff && !isSchoolAdminRole(req.user)) throw new HttpError(403, 'Only the school admin can set up staff faces.');
  if (!isStaff && req.user.role === 'TEACHER') {
    const ids = await teacherClassIds(req); const s = await Student.findOne({ _id: req.params.id, schoolId: req.user.schoolId }).select('classId').lean();
    if (ids !== null && s && !ids.map(String).includes(String(s.classId))) throw new HttpError(403, 'This student is not in your classes.');
  }
  if (req.body?.remove) { await Model.updateOne({ _id: req.params.id, schoolId: req.user.schoolId }, { $unset: { faceDescriptor: 1, faceDescriptors: 1 } }); return res.json({ success: true, message: 'Face removed.' }); }
  const list = Array.isArray(req.body?.descriptors) ? req.body.descriptors : req.body?.descriptor ? [req.body.descriptor] : [];
  if (!list.length || list.length > 5 || !list.every(validDescriptor)) throw new HttpError(400, 'Face data is not valid. Use a clear, front-facing photo.');
  const samples = list.map(round);
  const r = await Model.updateOne({ _id: req.params.id, schoolId: req.user.schoolId }, { $set: { faceDescriptors: samples, faceDescriptor: samples[0] } });
  if (!r.matchedCount) throw new HttpError(404, 'Not found.');
  res.json({ success: true, message: `Face saved (${samples.length} sample${samples.length > 1 ? 's' : ''}).`, data: { samples: samples.length } });
});
/** Face attendance for a class: students with their face samples (the matching happens on the phone). */
export const classFaces = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.classId)) throw new HttpError(400, 'Choose a class.');
  if (req.user.role === 'TEACHER') { const ids = await teacherClassIds(req); if (ids !== null && !ids.map(String).includes(String(req.params.classId))) throw new HttpError(403, 'This class is not assigned to you.'); }
  const students = await Student.find({ schoolId: req.user.schoolId, classId: req.params.classId, status: 'ACTIVE' }).select('+faceDescriptor +faceDescriptors name admissionNo photoUrl rollNo').sort({ rollNo: 1, name: 1 }).lean();
  res.json({ success: true, data: { items: students.map((s) => faceRow(s, { idNo: s.admissionNo, rollNo: s.rollNo || '' })) } });
});
/** Staff with their face samples (school admin: staff face setup and staff check-in). */
export const staffFaces = asyncHandler(async (req, res) => {
  const staff = await Teacher.find({ schoolId: req.user.schoolId, employmentStatus: { $ne: 'RELIEVED' } }).select('+faceDescriptor +faceDescriptors name staffId photoUrl designation staffCategory').sort({ name: 1 }).lean();
  res.json({ success: true, data: { items: staff.map((t) => faceRow(t, { idNo: t.staffId, role: t.staffCategory === 'OFFICE_STAFF' ? 'Office staff' : 'Teacher' })) } });
});
/** Everyone with a saved face (gate face check-in matches against the whole school). Only people with faces are sent. */
export const allFaces = asyncHandler(async (req, res) => {
  const [students, staff] = await Promise.all([
    Student.find({ schoolId: req.user.schoolId, status: 'ACTIVE' }).select('+faceDescriptor +faceDescriptors name admissionNo classId photoUrl').lean(),
    Teacher.find({ schoolId: req.user.schoolId, employmentStatus: { $ne: 'RELIEVED' } }).select('+faceDescriptor +faceDescriptors name staffId photoUrl').lean(),
  ]);
  const cls = new Map((await ClassRoom.find({ _id: { $in: [...new Set(students.map((s) => String(s.classId)))] } }).select('name section').lean()).map((c) => [String(c._id), classLabel(c)]));
  const short = (p) => samplesOf(p).map((d) => d.map((x) => +(+x).toFixed(4)));
  res.json({ success: true, data: { items: [
    ...students.map((s) => ({ kind: 'STUDENT', _id: s._id, name: s.name, idNo: s.admissionNo, className: cls.get(String(s.classId)) || '', photoUrl: s.photoUrl || '', descriptors: short(s) })),
    ...staff.map((t) => ({ kind: 'STAFF', _id: t._id, name: t.name, idNo: t.staffId, className: 'Staff', photoUrl: t.photoUrl || '', descriptors: short(t) })),
  ].filter((p) => p.descriptors.length) } });
});

// ============================================================ payroll (standard)
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthDaysOf = (month) => { const from = new Date(`${month}-01T00:00:00Z`), to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1); return Math.round((to - from) / 864e5); };
function payFor(t, lopDays, monthDays, otherDeductions) {
  return computePay({ basic: t.basicSalary || 0, hra: t.hra || 0, da: t.da || 0, otherAllowances: t.salaryAllowances || 0, lopDays, monthDays, pfApplicable: !!t.pfApplicable, esiApplicable: !!t.esiApplicable,
    professionalTax: t.professionalTax || 0, tdsMonthly: t.tdsMonthly || 0, otherDeductions: otherDeductions ?? t.salaryDeductions ?? 0 });
}
/** Run payroll for a month: LOP from staff attendance (approved leave excused), statutory deductions, net. Paid months are never changed. */
export const runPayroll = asyncHandler(async (req, res) => {
  const { month, branchId = req.user.branchId } = req.body || {};
  if (!MONTH.test(month || '')) throw new HttpError(400, 'Choose a valid month.');
  const from = new Date(`${month}-01T00:00:00Z`), to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1);
  const monthDays = monthDaysOf(month), schoolId = req.user.schoolId, scope = branchId ? { branchId } : {};
  const teachers = await Teacher.find({ schoolId, ...scope, employmentStatus: { $ne: 'RELIEVED' } }).lean();
  if (!teachers.length) throw new HttpError(400, 'There are no staff members to run payroll for.');
  const sheets = await Attendance.find({ schoolId, type: 'STAFF', date: { $gte: from, $lt: to }, ...scope }).select('date records').lean();
  const leaves = await Leave.find({ schoolId, applicantType: 'STAFF', status: 'APPROVED', fromDate: { $lt: to }, toDate: { $gte: from } }).select('applicantId fromDate toDate').lean();
  const excused = new Map();
  for (const l of leaves) {
    const set = excused.get(String(l.applicantId)) || new Set(); excused.set(String(l.applicantId), set);
    for (let d = new Date(Math.max(+new Date(l.fromDate), +from)); d < to && d <= new Date(l.toDate); d = new Date(+d + 864e5)) set.add(d.toISOString().slice(0, 10));
  }
  let drafted = 0, skipped = 0, total = 0;
  for (const t of teachers) {
    let lopSessions = 0;
    for (const sheet of sheets) {
      const rec = (sheet.records || []).find((r) => String(r.personId) === String(t._id));
      if (!rec || excused.get(String(t._id))?.has(new Date(sheet.date).toISOString().slice(0, 10))) continue;
      const ss = sessionsOf(rec); lopSessions += (ss.fn ? 0 : 1) + (ss.an ? 0 : 1);
    }
    const row = await Payroll.findOne({ schoolId, teacherId: t._id, month }).lean();
    if (row?.status === 'PAID') { skipped++; continue; }
    const lopDays = lopSessions / 2, p = payFor(t, lopDays, monthDays, row?.deductions);
    const data = { teacherName: t.name, staffId: t.staffId, designation: t.staffCategory === 'OFFICE_STAFF' ? 'Office staff' : 'Teacher', basic: t.basicSalary || 0, hra: t.hra || 0, da: t.da || 0, otherAllowances: t.salaryAllowances || 0,
      allowances: (t.hra || 0) + (t.da || 0) + (t.salaryAllowances || 0), deductions: p.otherDeductions, lopDays, monthDays, branchId: t.branchId,
      gross: p.gross, earned: p.earned, paidDays: p.paidDays, pf: p.pf, esi: p.esi, pt: p.pt, tds: p.tds, totalDeductions: p.totalDeductions, employerPf: p.employerPf, employerEsi: p.employerEsi, net: p.net };
    await Payroll.updateOne({ schoolId, teacherId: t._id, month }, { $set: data, $setOnInsert: { status: 'DRAFT', createdBy: req.user._id } }, { upsert: true });
    drafted++; total += p.net;
  }
  res.json({ success: true, message: `Payroll drafted for ${drafted} staff (net ${money(total)})${skipped ? `; ${skipped} already paid, left unchanged` : ''}.`, data: { drafted, skipped, total } });
});
/** Editing a payroll row (LOP days / other deductions / status) recalculates every amount. */
export async function payrollBeforeUpdate(req, patch, existing) {
  if (existing.status === 'PAID' && Object.keys(patch).some((k) => k !== 'status')) throw new HttpError(409, 'This payroll is already PAID and cannot be changed.');
  const MONEY = ['basic', 'hra', 'da', 'otherAllowances', 'allowances', 'deductions', 'lopDays', 'pt', 'tds'];
  for (const k of MONEY) if (patch[k] !== undefined && !(Number(patch[k]) >= 0)) throw new HttpError(400, `${k} must be zero or more.`);
  if (patch.status === 'PAID' && existing.status !== 'PAID') patch.paidAt = new Date();
  if (MONEY.some((k) => patch[k] !== undefined)) {
    const t = await Teacher.findById(existing.teacherId).lean() || {};
    const pick = (k, f) => Number(patch[k] !== undefined ? patch[k] : existing[k] ?? f) || 0;
    const basic = pick('basic', t.basicSalary), hra = pick('hra', t.hra), da = pick('da', t.da);
    // "allowances" alone (older screens) = total allowances; otherwise the parts are edited
    const otherAllowances = patch.otherAllowances !== undefined ? Number(patch.otherAllowances) || 0
      : patch.allowances !== undefined && patch.hra === undefined && patch.da === undefined ? Math.max(0, Number(patch.allowances) - hra - da) : pick('otherAllowances', t.salaryAllowances);
    const lopDays = pick('lopDays', 0);
    if (lopDays > (existing.monthDays || monthDaysOf(existing.month))) throw new HttpError(400, 'LOP days cannot be more than the days in the month.');
    const p = computePay({ basic, hra, da, otherAllowances, lopDays, monthDays: existing.monthDays || monthDaysOf(existing.month),
      pfApplicable: !!t.pfApplicable, esiApplicable: !!t.esiApplicable, professionalTax: pick('pt', t.professionalTax), tdsMonthly: pick('tds', t.tdsMonthly), otherDeductions: pick('deductions', 0) });
    Object.assign(patch, { basic, hra, da, otherAllowances, allowances: hra + da + otherAllowances, lopDays, gross: p.gross, earned: p.earned, paidDays: p.paidDays, pf: p.pf, esi: p.esi, pt: p.pt, tds: p.tds,
      totalDeductions: p.totalDeductions, employerPf: p.employerPf, employerEsi: p.employerEsi, net: p.net });
  }
  return patch;
}
export const markMonthPaid = asyncHandler(async (req, res) => {
  const { month } = req.body || {};
  if (!MONTH.test(month || '')) throw new HttpError(400, 'Choose a valid month.');
  const r = await Payroll.updateMany({ schoolId: req.user.schoolId, month, status: 'DRAFT' }, { $set: { status: 'PAID', paidAt: new Date() } });
  res.json({ success: true, message: `${r.modifiedCount || 0} payslip(s) marked as paid for ${month}.` });
});
/** Salary register for a month (Excel). */
export const payrollRegister = asyncHandler(async (req, res) => {
  const month = String(req.query.month || '');
  if (!MONTH.test(month)) throw new HttpError(400, 'Choose a valid month.');
  const rows = await Payroll.find({ schoolId: req.user.schoolId, month }).sort({ teacherName: 1 }).lean();
  const head = ['Staff ID', 'Name', 'Designation', 'Month days', 'LOP days', 'Paid days', 'Basic', 'HRA', 'DA', 'Other allowances', 'Gross', 'Earned', 'PF', 'ESI', 'Prof. tax', 'TDS', 'Other deductions', 'Total deductions', 'Net pay', 'Employer PF', 'Employer ESI', 'Status'];
  const data = [head, ...rows.map((r) => [r.staffId || '', r.teacherName || '', r.designation || '', r.monthDays || '', r.lopDays || 0, r.paidDays ?? '', r.basic || 0, r.hra || 0, r.da || 0, r.otherAllowances ?? r.allowances ?? 0,
    r.gross ?? '', r.earned ?? '', r.pf || 0, r.esi || 0, r.pt || 0, r.tds || 0, r.deductions || 0, r.totalDeductions ?? r.deductions ?? 0, r.net || 0, r.employerPf || 0, r.employerEsi || 0, r.status])];
  const sum = (i) => data.slice(1).reduce((n, x) => n + (Number(x[i]) || 0), 0);
  data.push(['', 'TOTAL', '', '', '', '', sum(6), sum(7), sum(8), sum(9), sum(10), sum(11), sum(12), sum(13), sum(14), sum(15), sum(16), sum(17), sum(18), sum(19), sum(20), '']);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="salary-register-${month}.xlsx"`);
  res.send(xlsxBuffer(data, `Salary ${month}`));
});
/** Payslip PDF (school admin, or the staff member's own). */
export const payslipPdf = asyncHandler(async (req, res) => {
  if (!oidOk(req.params.id)) throw new HttpError(404, 'Payslip not found.');
  const row = await Payroll.findOne({ _id: req.params.id, schoolId: req.user.schoolId }).lean();
  if (!row) throw new HttpError(404, 'Payslip not found.');
  const t = await Teacher.findById(row.teacherId).lean() || {};
  if (!isSchoolAdminRole(req.user) && String(t.userId) !== String(req.user._id)) throw new HttpError(403, 'This is not your payslip.');
  const school = await School.findById(req.user.schoolId).select('name address city state').lean();
  const p = new Pdf(); const W = 595, L = 40, R = W - 40, blue = [20, 71, 230];
  const [y0, m0] = row.month.split('-'); const monthName = new Date(Date.UTC(+y0, +m0 - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  p.rect(0, 0, W, 86, { fill: blue });
  p.text(L, 36, school?.name || 'School', { size: 17, bold: true, color: [255, 255, 255] });
  p.text(L, 56, [school?.address, school?.city, school?.state].filter(Boolean).join(', ').slice(0, 90), { size: 9, color: [220, 230, 255] });
  p.text(R, 36, 'PAYSLIP', { size: 15, bold: true, color: [255, 255, 255], align: 'right' }); p.text(R, 56, monthName, { size: 10, color: [220, 230, 255], align: 'right' });
  let y = 116;
  const info = [['Employee', row.teacherName || t.name || ''], ['Staff ID', row.staffId || ''], ['Designation', row.designation || ''], ['Bank', [t.bankName, t.bankAccountNo ? 'A/c XXXX' + String(t.bankAccountNo).slice(-4) : ''].filter(Boolean).join(' · ')],
    ['PAN', t.pan ? `${String(t.pan).slice(0, 2)}XXXXX${String(t.pan).slice(-3)}` : ''], ['UAN / ESI no', [t.uan, t.esiNo].filter(Boolean).join(' / ')], ['Days in month', String(row.monthDays || '')], ['Paid days / LOP', `${row.paidDays ?? ''} / ${row.lopDays || 0}`]];
  info.forEach(([k, v], i) => { const x = i % 2 ? 310 : L, yy = y + Math.floor(i / 2) * 18; p.text(x, yy, k, { size: 9, color: [100, 116, 139] }); p.text(x + 95, yy, v || '—', { size: 9.5, bold: true }); });
  y += 4 * 18 + 16;
  p.rect(L, y, R - L, 22, { fill: [241, 245, 249] }); p.text(L + 8, y + 15, 'Earnings', { size: 10, bold: true }); p.text(300, y + 15, 'Amount', { size: 10, bold: true, align: 'right' });
  p.text(318, y + 15, 'Deductions', { size: 10, bold: true }); p.text(R - 8, y + 15, 'Amount', { size: 10, bold: true, align: 'right' });
  const ratio = (row.monthDays ? (row.monthDays - (row.lopDays || 0)) / row.monthDays : 1);
  const earn = [['Basic', row.basic], ['HRA', row.hra], ['DA', row.da], ['Other allowances', row.otherAllowances ?? row.allowances]].filter(([, v]) => v).map(([k, v]) => [k, Math.round(v * ratio)]);
  const ded = [['Provident fund (PF)', row.pf], ['ESI', row.esi], ['Professional tax', row.pt], ['Income tax (TDS)', row.tds], ['Other deductions', row.deductions]].filter(([, v]) => v);
  y += 22;
  const n = Math.max(earn.length, ded.length, 1);
  for (let i = 0; i < n; i++) {
    const yy = y + 18 * i + 13;
    if (earn[i]) { p.text(L + 8, yy, earn[i][0], { size: 9.5 }); p.text(300, yy, money(earn[i][1]), { size: 9.5, align: 'right' }); }
    if (ded[i]) { p.text(318, yy, ded[i][0], { size: 9.5 }); p.text(R - 8, yy, money(ded[i][1]), { size: 9.5, align: 'right' }); }
  }
  y += 18 * n + 6; p.line(L, y, R, y);
  p.text(L + 8, y + 16, 'Total earnings', { size: 10, bold: true }); p.text(300, y + 16, money(row.earned ?? row.gross), { size: 10, bold: true, align: 'right' });
  p.text(318, y + 16, 'Total deductions', { size: 10, bold: true }); p.text(R - 8, y + 16, money(row.totalDeductions ?? row.deductions), { size: 10, bold: true, align: 'right' });
  y += 34; p.rect(L, y, R - L, 34, { fill: [236, 253, 245] });
  p.text(L + 10, y + 22, 'NET PAY', { size: 12, bold: true, color: [4, 120, 87] }); p.text(R - 10, y + 22, money(row.net), { size: 14, bold: true, color: [4, 120, 87], align: 'right' });
  y += 52;
  if (row.employerPf || row.employerEsi) { p.text(L, y, `Employer contribution (not deducted): PF ${money(row.employerPf)} · ESI ${money(row.employerEsi)}`, { size: 8.5, color: [100, 116, 139] }); y += 14; }
  p.text(L, y, `Status: ${row.status === 'PAID' ? `Paid${row.paidAt ? ' on ' + dmy(row.paidAt) : ''}` : 'Draft'}`, { size: 8.5, color: [100, 116, 139] });
  p.text(L, 800, 'This is a computer-generated payslip and does not need a signature.', { size: 8, color: [148, 163, 184] });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="payslip-${row.staffId || 'staff'}-${row.month}.pdf"`);
  res.send(p.build());
});
/** Staff: own payslips. */
export const myPayslips = asyncHandler(async (req, res) => {
  const t = await Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id').lean();
  const items = t ? await Payroll.find({ schoolId: req.user.schoolId, teacherId: t._id }).sort({ month: -1 }).limit(36).select('month net gross earned totalDeductions status paidAt lopDays').lean() : [];
  res.json({ success: true, data: { items } });
});

// ============================================================ WhatsApp
export const whatsappTestSend = asyncHandler(async (req, res) => {
  try { await whatsappTest(req.user.schoolId, req.body?.phone); } catch (e) { throw new HttpError(400, e.message); }
  res.json({ success: true, message: 'Test message sent. Check WhatsApp on that phone.' });
});
export const whatsappLog = asyncHandler(async (req, res) => {
  const since = new Date(Date.now() - 864e5);
  const [items, sent24, failed24] = await Promise.all([
    WhatsAppLog.find({ schoolId: req.user.schoolId }).sort({ createdAt: -1 }).limit(100).lean(),
    WhatsAppLog.countDocuments({ schoolId: req.user.schoolId, status: 'SENT', createdAt: { $gte: since } }),
    WhatsAppLog.countDocuments({ schoolId: req.user.schoolId, status: 'FAILED', createdAt: { $gte: since } }),
  ]);
  res.json({ success: true, data: { items: items.map((i) => ({ ...i, to: i.to ? `+${String(i.to).slice(0, 4)}XXXX${String(i.to).slice(-2)}` : '' })), sent24, failed24, serverReady: whatsappConfigured() } });
});

// ============================================================ AI insights
const insightCache = new Map();
/** Early warnings for the school: students at risk (attendance, marks, fees), class trends, and an AI summary with actions. */
export const insights = asyncHandler(async (req, res) => {
  const key = `${req.user.schoolId}:${req.user.role === 'TEACHER' ? req.user._id : 'all'}`;
  const hit = insightCache.get(key);
  if (hit && Date.now() - hit.at < 3 * 3600e3 && !req.query.refresh) return res.json({ success: true, data: hit.data });
  const schoolId = req.user.schoolId, since = new Date(Date.now() - 30 * 864e5), prev = new Date(Date.now() - 60 * 864e5);
  let classIds = null;
  if (req.user.role === 'TEACHER') { const ids = await teacherClassIds(req); classIds = ids === null ? null : ids.map(String); }
  const sq = { schoolId, status: 'ACTIVE', ...(classIds ? { classId: { $in: classIds } } : {}) };
  const [students, classes, sheets, sheetsPrev, invoices, exams] = await Promise.all([
    Student.find(sq).select('name admissionNo classId').lean(), ClassRoom.find({ schoolId }).select('name section').lean(),
    Attendance.find({ schoolId, type: 'STUDENT', date: { $gte: since }, ...(classIds ? { classId: { $in: classIds } } : {}) }).select('classId records').lean(),
    Attendance.find({ schoolId, type: 'STUDENT', date: { $gte: prev, $lt: since }, ...(classIds ? { classId: { $in: classIds } } : {}) }).select('classId records').lean(),
    FeeInvoice.find({ schoolId, status: { $ne: 'PAID' }, dueDate: { $lt: new Date() } }).select('studentId amount discount paid dueDate').lean(),
    Exam.find({ schoolId, published: true }).sort({ endDate: -1, createdAt: -1 }).limit(2).select('name schedule').lean(),
  ]);
  const cls = new Map(classes.map((c) => [String(c._id), c])), stu = new Map(students.map((s) => [String(s._id), s]));
  const attOf = (list) => { const m = new Map(); for (const d of list) for (const r of d.records || []) { const ss = sessionsOf(r), v = m.get(String(r.personId)) || [0, 0]; v[0] += (ss.fn ? 1 : 0) + (ss.an ? 1 : 0); v[1] += 2; m.set(String(r.personId), v); } return m; };
  const att = attOf(sheets), attPrev = attOf(sheetsPrev);
  const pct = (v) => (v && v[1] ? Math.round((v[0] / v[1]) * 100) : null);
  // marks: % in the latest exam vs the one before
  const markPct = async (exam) => {
    if (!exam) return new Map();
    const max = new Map((exam.schedule || []).map((r) => [String(r.subjectId), r.maxMarks || 100]));
    const rows = await Mark.find({ schoolId, examId: exam._id }).select('studentId subjectId marks absent').lean();
    const m = new Map(); for (const r of rows) { const v = m.get(String(r.studentId)) || [0, 0]; v[0] += r.absent ? 0 : r.marks; v[1] += max.get(String(r.subjectId)) || 100; m.set(String(r.studentId), v); }
    return new Map([...m].map(([k, v]) => [k, v[1] ? Math.round((v[0] / v[1]) * 100) : null]));
  };
  const [mNow, mPrev] = [await markPct(exams[0]), await markPct(exams[1])];
  const dues = new Map(); for (const i of invoices) { const owe = (i.amount || 0) - (i.discount || 0) - (i.paid || 0); if (owe > 0) { const v = dues.get(String(i.studentId)) || { owe: 0, days: 0 }; v.owe += owe; v.days = Math.max(v.days, Math.round((Date.now() - new Date(i.dueDate)) / 864e5)); dues.set(String(i.studentId), v); } }
  const atRisk = [];
  for (const s of students) {
    const k = String(s._id), reasons = []; let score = 0;
    const a = pct(att.get(k)), ap = pct(attPrev.get(k));
    if (a !== null && a < 75) { reasons.push(`Attendance ${a}% in the last 30 days`); score += a < 60 ? 3 : 2; }
    if (a !== null && ap !== null && ap - a >= 15) { reasons.push(`Attendance fell from ${ap}% to ${a}%`); score += 1; }
    const mn = mNow.get(k), mp = mPrev.get(k);
    if (mn != null && mn < 35) { reasons.push(`Scored ${mn}% in ${exams[0].name}`); score += 3; }
    if (mn != null && mp != null && mp - mn >= 15) { reasons.push(`Marks fell from ${mp}% to ${mn}%`); score += 2; }
    const d = dues.get(k);
    if (d && d.days > 30 && !classIds) { reasons.push(`Fees ₹${Math.round(d.owe).toLocaleString('en-IN')} overdue ${d.days} days`); score += d.days > 60 ? 2 : 1; }
    if (score) atRisk.push({ studentId: s._id, name: s.name, admissionNo: s.admissionNo, className: classLabel(cls.get(String(s.classId))), score, level: score >= 4 ? 'HIGH' : score >= 2 ? 'MEDIUM' : 'LOW', reasons });
  }
  atRisk.sort((x, y) => y.score - x.score);
  const byClass = new Map(); for (const d of sheets) for (const r of d.records || []) { const ss = sessionsOf(r), k = String(d.classId), v = byClass.get(k) || [0, 0]; v[0] += (ss.fn ? 1 : 0) + (ss.an ? 1 : 0); v[1] += 2; byClass.set(k, v); }
  const classTrend = [...byClass].map(([k, v]) => ({ className: classLabel(cls.get(k)), attendance: pct(v) })).filter((c) => c.className).sort((a, b) => a.attendance - b.attendance).slice(0, 8);
  const all = [...att.values()].reduce((n, v) => [n[0] + v[0], n[1] + v[1]], [0, 0]), allPrev = [...attPrev.values()].reduce((n, v) => [n[0] + v[0], n[1] + v[1]], [0, 0]);
  const overdueTotal = classIds ? null : Math.round([...dues.values()].reduce((n, v) => n + v.owe, 0));
  const stats = { students: students.length, attendance: pct(all), attendancePrev: pct(allPrev), atRiskHigh: atRisk.filter((x) => x.level === 'HIGH').length, atRiskTotal: atRisk.length,
    feesOverdue: overdueTotal, feeDefaulters: classIds ? null : [...dues.values()].filter((v) => v.days > 30).length, latestExam: exams[0]?.name || '' };
  let summary = null;
  try {
    summary = await generateJson([
      { role: 'system', content: 'You are an experienced school principal advisor in India. From the numbers, write a short, practical briefing for the school management: 2-3 sentence summary and 3-5 concrete actions (who should do what this week). Plain, kind English. Do not invent numbers.' },
      { role: 'user', content: JSON.stringify({ stats, lowestClasses: classTrend.slice(0, 4), topRisks: atRisk.slice(0, 8).map((x) => ({ className: x.className, reasons: x.reasons })) }) },
    ], { type: 'object', properties: { summary: { type: 'string' }, actions: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'actions'] }, { maxTokens: 600, temperature: 0.3 });
  } catch { summary = null; }
  if (!summary?.summary) summary = { summary: `${stats.atRiskTotal} student(s) need attention (${stats.atRiskHigh} high). Attendance is ${stats.attendance ?? '—'}% this month${stats.attendancePrev != null ? ` (was ${stats.attendancePrev}%)` : ''}.${overdueTotal ? ` Fees overdue: ₹${overdueTotal.toLocaleString('en-IN')}.` : ''}`,
    actions: ['Class teachers call parents of high-risk students this week.', 'Plan remedial classes for students below 35%.', 'Send fee reminders to families overdue more than 30 days.'], ai: false };
  const data = { generatedAt: new Date(), stats, summary: summary.summary, actions: (summary.actions || []).slice(0, 5), ai: summary.ai !== false, atRisk: atRisk.slice(0, 60), classTrend };
  insightCache.set(key, { at: Date.now(), data });
  res.json({ success: true, data });
});

// QR picture for any short text (e.g. the online admission link), for printing.
export const qrPicture = asyncHandler(async (req, res) => {
  const text = String(req.query.text || '').slice(0, 300);
  if (!text) throw new HttpError(400, 'Text is required');
  res.json({ success: true, data: { svg: qrSvg(text, Math.min(400, Math.max(80, Number(req.query.size) || 180))) } });
});
