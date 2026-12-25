// Public pages (no login): online admission form and the school's privacy notice.
//   GET  /api/v1/public/admission/:code   form details (only when the school switched it on)
//   POST /api/v1/public/admission/:code   submit an application -> Admissions (source ONLINE), school admins told
//   GET  /api/v1/public/privacy/:code     privacy notice (DPDP Act 2023)
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Admission, ClassRoom } from '../models/academic.models.js';
import { Notification } from '../models/ops.models.js';
import School from '../models/School.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { publicPrivacyPolicy } from '../modules/features.controller.js';
import * as WS from '../modules/website.controller.js';

const router = Router();
const submitLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, validate: { trustProxy: false }, message: { success: false, message: 'Too many applications from this network. Please try again later.' } });
const DEFAULT_CLASSES = ['Pre-KG', 'LKG', 'UKG', ...Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`)];

async function openSchool(code) {
  const school = await School.findOne({ code: String(code || '').toUpperCase(), isActive: { $ne: false } }).select('name code address city state phone email logoUrl branding onlineAdmission privacy').lean();
  if (!school) throw new HttpError(404, 'School not found. Please check the link.');
  if (!school.onlineAdmission?.enabled) throw new HttpError(403, 'Online admission is closed for this school right now.');
  return school;
}
async function classesOf(school) {
  if (school.onlineAdmission?.classes?.length) return school.onlineAdmission.classes;
  const names = [...new Set((await ClassRoom.find({ schoolId: school._id }).select('name').lean()).map((c) => c.name).filter(Boolean))];
  return names.length ? names : DEFAULT_CLASSES;
}

router.get('/admission/:code', asyncHandler(async (req, res) => {
  const school = await openSchool(req.params.code);
  res.json({ success: true, data: { schoolName: school.name, code: school.code, address: [school.address, school.city, school.state].filter(Boolean).join(', '), phone: school.phone || '',
    email: school.email || '', logoUrl: school.logoUrl || school.branding?.logoUrl || '', note: school.onlineAdmission?.note || '', classes: await classesOf(school), privacyVersion: school.privacy?.version || '1.0' } });
}));

router.post('/admission/:code', submitLimit, asyncHandler(async (req, res) => {
  const school = await openSchool(req.params.code);
  const b = req.body || {};
  if (b.website) return res.status(201).json({ success: true, message: 'Application received.' });   // hidden field: filled only by bots
  const text = (k, n = 120) => String(b[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const need = [['applicantName', "Child's name"], ['dob', 'Date of birth'], ['gender', 'Gender'], ['appliedClass', 'Class'], ['parentName', 'Parent name'], ['phone', 'Mobile number']];
  for (const [k, l] of need) if (!text(k)) throw new HttpError(400, `${l} is required.`);
  const phone = text('phone').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'Enter a valid 10-digit mobile number.');
  const dob = new Date(text('dob'));
  if (Number.isNaN(dob.getTime()) || dob > new Date() || dob < new Date('1995-01-01')) throw new HttpError(400, 'Enter a valid date of birth.');
  if (!['MALE', 'FEMALE', 'OTHER'].includes(text('gender'))) throw new HttpError(400, 'Choose the gender.');
  const classes = await classesOf(school);
  if (!classes.includes(text('appliedClass'))) throw new HttpError(400, 'Choose a class from the list.');
  if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text('email'))) throw new HttpError(400, 'Enter a valid e-mail address.');
  if (b.apaarId && !/^\d{12}$/.test(String(b.apaarId).replace(/\s/g, ''))) throw new HttpError(400, 'APAAR ID must be 12 digits.');
  if (b.consent !== true) throw new HttpError(400, 'Please accept the privacy notice to apply.');
  let photoUrl = '';
  if (b.photoUrl) { photoUrl = String(b.photoUrl); if (!/^data:image\/(jpeg|png|webp);base64,/.test(photoUrl) || photoUrl.length > 420000) throw new HttpError(400, 'Photo must be a JPG / PNG under 300 KB.'); }
  const dup = await Admission.findOne({ schoolId: school._id, phone, applicantName: new RegExp(`^${text('applicantName').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), createdAt: { $gte: new Date(Date.now() - 60 * 864e5) } }).select('applicationNo').lean();
  if (dup) throw new HttpError(409, `An application for this child is already received${dup.applicationNo ? ` (application no ${dup.applicationNo})` : ''}. The school will contact you.`);
  const branch = await Branch.findOne({ schoolId: school._id }).sort({ createdAt: 1 }).select('_id').lean();
  const upd = await School.findOneAndUpdate({ _id: school._id }, { $inc: { 'onlineAdmission.lastNo': 1 } }, { new: true }).select('onlineAdmission').lean();
  const applicationNo = `${new Date().getFullYear()}-${String(upd?.onlineAdmission?.lastNo || 1).padStart(4, '0')}`;
  await Admission.create({ schoolId: school._id, branchId: branch?._id, applicantName: text('applicantName'), dob, gender: text('gender'), appliedClass: text('appliedClass'), appliedGroup: text('appliedGroup', 60),
    parentName: text('parentName'), parentOccupation: text('parentOccupation', 80), motherName: text('motherName'), fatherName: text('fatherName'), guardianName: text('guardianName'), phone, email: text('email'),
    address: text('address', 400), previousSchool: text('previousSchool', 150), apaarId: String(b.apaarId || '').replace(/\s/g, ''), remarks: text('remarks', 500), photoUrl,
    source: 'ONLINE', status: 'APPLIED', applicationNo, consentAt: new Date(), consentVersion: school.privacy?.version || '1.0', consentIp: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() });
  const admins = await User.find({ schoolId: school._id, role: { $in: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT'] }, isActive: { $ne: false } }).select('_id').lean();
  if (admins.length) await Notification.create({ schoolId: school._id, branchId: branch?._id, title: 'New online admission', body: `${text('applicantName')} applied for ${text('appliedClass')} (application ${applicationNo}). Parent: ${text('parentName')}, ${phone}.`,
    audience: 'TARGETED', recipientUserIds: admins.map((a) => a._id), fromDate: new Date(), toDate: new Date(Date.now() + 7 * 864e5), source: 'NOTICE' }).catch(() => {});
  res.status(201).json({ success: true, message: `Application received. Your application number is ${applicationNo}. The school will contact you on ${phone}.`, data: { applicationNo } });
}));

router.get('/privacy/:code', publicPrivacyPolicy);
// School websites (public, no login): /site/<code> on the website portal reads these.
const enquiryLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, validate: { trustProxy: false }, message: { success: false, message: 'Too many messages from this network. Please try again later.' } });
router.get('/site/:code', WS.publicSite);
router.get('/site/:code/page', WS.publicPage);
router.get('/site/:code/page/:slug', WS.publicPage);
router.post('/site/:code/enquiry', enquiryLimit, WS.publicEnquiry);
router.get('/site-media/:id', WS.publicMedia);
router.get('/site-photo/:kind/:id/:i', WS.publicPhoto);
router.get('/site-photo/:kind/:id', WS.publicPhoto);

export default router;
