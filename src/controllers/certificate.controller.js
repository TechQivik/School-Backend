import mongoose from 'mongoose';
import { Student, ClassRoom, AcademicYear } from '../models/academic.models.js';
import { Certificate } from '../models/ops.models.js';
import School from '../models/School.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import { buildCertificatesPdf } from '../utils/certificatePdf.js';
import { isSchoolAdminRole } from '../utils/roles.js';
import { loadFamily, ownsStudent } from '../utils/family.js';

const TYPES = ['BONAFIDE', 'TC', 'CONDUCT', 'ACHIEVEMENT'];
const PREFIX = { BONAFIDE: 'BON', TC: 'TC', CONDUCT: 'CON', ACHIEVEMENT: 'ACH' };

// BON-2026-0001 : prefix, year, running number per school and certificate type
async function serialStart(schoolId, type) { return Certificate.countDocuments({ schoolId, type }); }
const serial = (type, n, date = new Date()) => `${PREFIX[type]}-${new Date(date).getFullYear()}-${String(n).padStart(4, '0')}`;

export async function certificateBeforeCreate(req, data) {
  if (!TYPES.includes(data.type)) throw new HttpError(400, 'Choose a certificate type.');
  if (!mongoose.isValidObjectId(data.studentId)) throw new HttpError(400, 'Choose a student.');
  const st = await Student.findOne({ _id: data.studentId, schoolId: req.user.schoolId }).select('branchId').lean();
  if (!st) throw new HttpError(404, 'Student not found.');
  if (!isSchoolAdminRole(req.user) && String(st.branchId) !== String(req.user.branchId)) throw new HttpError(403, 'This student belongs to another branch.');
  if (!data.serialNo) data.serialNo = serial(data.type, (await serialStart(req.user.schoolId, data.type)) + 1, data.issuedOn);
  return { data, branchId: st.branchId };
}

const DEFAULT_DESIGN = { accentColor: '#1d63ed', borderColor: '#b48214', classTeacherLabel: 'Class Teacher', principalLabel: 'Principal', footerText: 'This is a computer generated certificate.' };
export const readDesign = asyncHandler(async (req, res) => {
  const school = await School.findById(req.user.schoolId).select('certificateDesign').lean();
  res.json({ success: true, data: { design: { ...DEFAULT_DESIGN, ...(school?.certificateDesign || {}) } } });
});
export const saveDesign = asyncHandler(async (req, res) => {
  const input = req.body?.design;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Enter a valid certificate design.');
  const design = { ...DEFAULT_DESIGN };
  for (const key of ['accentColor', 'borderColor']) {
    const value = input[key] ?? design[key];
    if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) throw new HttpError(400, `Choose a valid ${key === 'accentColor' ? 'accent' : 'border'} colour.`);
    design[key] = value;
  }
  for (const [key, label] of [['classTeacherLabel', 'Class teacher label'], ['principalLabel', 'Principal label'], ['footerText', 'Footer text']]) {
    const value = String(input[key] ?? design[key]).trim();
    if (!value || value.length > (key === 'footerText' ? 120 : 40)) throw new HttpError(400, `${label} is required and must fit its limit.`);
    design[key] = value;
  }
  const school = await School.findById(req.user.schoolId);
  if (!school) throw new HttpError(404, 'School not found.');
  school.certificateDesign = design;
  await school.save();
  res.json({ success: true, message: 'Certificate design saved.', data: { design } });
});

// POST /certificates/bulk { classId, type, remark?, issuedOn? }  -> one certificate per active student of the class
export const bulkGenerate = asyncHandler(async (req, res) => {
  const { classId, type, remark, issuedOn } = req.body || {};
  if (!TYPES.includes(type)) throw new HttpError(400, 'Choose a certificate type.');
  if (!mongoose.isValidObjectId(classId)) throw new HttpError(400, 'Choose a class.');
  const cls = await ClassRoom.findOne({ _id: classId, ...branchFilter(req) }).lean();
  if (!cls) throw new HttpError(404, 'Class not found.');
  // studentIds (optional): only these students of the class (sheet 24 Dec #55); empty = the whole class
  const picked = Array.isArray(req.body?.studentIds) ? [...new Set(req.body.studentIds.map(String))] : [];
  if (picked.some((id) => !mongoose.isValidObjectId(id))) throw new HttpError(400, 'Choose valid students.');
  const students = await Student.find({ schoolId: req.user.schoolId, branchId: cls.branchId, classId, status: 'ACTIVE', ...(picked.length ? { _id: { $in: picked } } : {}) }).sort({ name: 1 }).select('_id').lean();
  if (picked.length && students.length !== picked.length) throw new HttpError(400, 'Every selected student must be an active student of this class.');
  if (!students.length) throw new HttpError(400, 'There are no active students in this class.');
  const have = new Set((await Certificate.find({ schoolId: req.user.schoolId, type, studentId: { $in: students.map((s) => s._id) } }).select('studentId').lean()).map((c) => String(c.studentId)));
  const todo = students.filter((s) => !have.has(String(s._id)));
  let n = await serialStart(req.user.schoolId, type);
  const when = issuedOn ? new Date(issuedOn) : new Date();
  if (Number.isNaN(when.getTime())) throw new HttpError(400, 'Invalid issue date.');
  const docs = todo.map((s) => ({ schoolId: req.user.schoolId, branchId: cls.branchId, studentId: s._id, type, serialNo: serial(type, ++n, when), issuedOn: when, remark: remark ? String(remark).slice(0, 300) : undefined, createdBy: req.user._id }));
  if (docs.length) await Certificate.insertMany(docs);
  res.status(201).json({ success: true, message: docs.length ? `${docs.length} certificate(s) generated${students.length - docs.length ? `; ${students.length - docs.length} student(s) already had one` : ''}.` : `Nothing new: all ${students.length} student(s) already have this certificate.`, data: { created: docs.length, existing: students.length - docs.length, students: students.length } });
});

async function toItems(certs, schoolId) {
  const [school, students] = await Promise.all([School.findById(schoolId).select('name city state certificateDesign').lean(), Student.find({ _id: { $in: certs.map((c) => c.studentId) } }).select('name admissionNo dob classId').lean()]);
  const classes = await ClassRoom.find({ _id: { $in: students.map((s) => s.classId).filter(Boolean) } }).select('name section academicYearId').lean();
  const years = await AcademicYear.find({ _id: { $in: classes.map((c) => c.academicYearId).filter(Boolean) } }).select('name').lean();
  const sMap = new Map(students.map((s) => [String(s._id), s])), cMap = new Map(classes.map((c) => [String(c._id), c])), yMap = new Map(years.map((y) => [String(y._id), y.name]));
  return certs.map((cert) => { const student = sMap.get(String(cert.studentId)), cls = cMap.get(String(student?.classId)); return { cert, school, student, cls, year: yMap.get(String(cls?.academicYearId)) }; });
}
const send = (res, buf, name, inline) => {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name}"`);
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
};
const safe = (s) => String(s || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'certificate';

// GET /certificates/:id/pdf   (?inline=1 to open in the browser instead of downloading)
export const certificatePdf = asyncHandler(async (req, res) => {
  const cert = await Certificate.findOne({ _id: req.params.id, ...branchFilter(req) }).lean();
  if (!cert) throw new HttpError(404, 'Certificate not found.');
  if (['PARENT', 'STUDENT'].includes(req.user.role) && !ownsStudent(await loadFamily(req), cert.studentId)) throw new HttpError(404, 'Certificate not found.');
  const [item] = await toItems([cert], req.user.schoolId);
  send(res, buildCertificatesPdf([item]), `Certificate-${cert.type}-${safe(item.student?.name)}.pdf`, req.query.inline === '1');
});

// GET /certificates/bulk-pdf?classId=..&type=..   all certificates of that type for the class, one page each
export const bulkPdf = asyncHandler(async (req, res) => {
  const { classId, type } = req.query;
  if (!TYPES.includes(type) || !mongoose.isValidObjectId(classId)) throw new HttpError(400, 'Choose a class and a certificate type.');
  const cls = await ClassRoom.findOne({ _id: classId, ...branchFilter(req) }).lean();
  if (!cls) throw new HttpError(404, 'Class not found.');
  const ids = (await Student.find({ schoolId: req.user.schoolId, classId }).select('_id').lean()).map((s) => s._id);
  const certs = await Certificate.find({ schoolId: req.user.schoolId, type, studentId: { $in: ids } }).sort({ serialNo: 1 }).lean();
  if (!certs.length) throw new HttpError(404, 'No certificates of this type exist for the class yet. Use "Bulk generate" first.');
  send(res, buildCertificatesPdf(await toItems(certs, req.user.schoolId)), `Certificates-${type}-${safe(cls.name)}${cls.section || ''}.pdf`, req.query.inline === '1');
});
