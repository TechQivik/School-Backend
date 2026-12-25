import mongoose from 'mongoose';
import { Feedback, Notification } from '../models/ops.models.js';
import { ClassRoom, Student, Subject, Teacher } from '../models/academic.models.js';
import User from '../models/User.js';
import { loadFamily, ownsStudent } from '../utils/family.js';
import { branchFilter } from '../middleware/tenant.middleware.js';
import HttpError from '../utils/httpError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isSchoolAdminRole } from '../utils/roles.js';

const CATEGORIES = new Set(['ACADEMIC', 'TEACHING', 'FACILITIES', 'TRANSPORT', 'OTHER']);
const STATUSES = new Set(['REVIEWED', 'RESOLVED']);

export const listFeedback = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const filter = isSchoolAdminRole(req.user)
    ? branchFilter(req)
    : req.user.role === 'TEACHER'
      ? { schoolId: req.user.schoolId, branchId: req.user.branchId, reporterRole: 'PARENT' }
      : { schoolId: req.user.schoolId, reporterUserId: req.user._id };
  if (req.query.status) {
    if (!['OPEN', 'REVIEWED', 'RESOLVED'].includes(req.query.status)) throw new HttpError(400, 'Invalid feedback status.');
    filter.status = req.query.status;
  }
  if (req.query.category) {
    if (!CATEGORIES.has(req.query.category)) throw new HttpError(400, 'Invalid feedback category.');
    filter.$or = [{ category: req.query.category }, { 'ratings.category': req.query.category }];
  }
  const [items, total] = await Promise.all([
    Feedback.find(filter).populate('studentId', 'name admissionNo').populate('classId', 'name section').populate('reporterUserId', 'name role').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Feedback.countDocuments(filter),
  ]);
  res.json({ success: true, data: { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
});

export const submitFeedback = asyncHandler(async (req, res) => {
  const { subject, message } = req.body || {};
  let { category, rating } = req.body || {};
  // Sheet 24 Dec (mobile #8): one submission can rate each category separately: ratings = [{ category, rating 1-5, remark }]
  let ratings = [];
  if (Array.isArray(req.body?.ratings) && req.body.ratings.length) {
    const seen = new Set();
    for (const r of req.body.ratings) {
      if (!CATEGORIES.has(r?.category)) throw new HttpError(400, 'Choose a valid feedback category.');
      if (seen.has(r.category)) throw new HttpError(400, 'Rate each category only once.');
      seen.add(r.category);
      if (!Number.isInteger(Number(r.rating)) || Number(r.rating) < 1 || Number(r.rating) > 5) throw new HttpError(400, 'Each rating must be from 1 to 5 stars.');
      const remark = String(r.remark || '').trim();
      if (remark.length > 500) throw new HttpError(400, 'Each remark can be up to 500 characters.');
      ratings.push({ category: r.category, rating: Number(r.rating), remark });
    }
    category = ratings.length === 1 ? ratings[0].category : 'GENERAL';
    rating = Math.round(ratings.reduce((n, r) => n + r.rating, 0) / ratings.length);
  }
  if (!CATEGORIES.has(category) && category !== 'GENERAL') throw new HttpError(400, 'Choose a feedback category.');
  if (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5) throw new HttpError(400, 'Rating must be from 1 to 5.');
  const LABEL = { ACADEMIC: 'Academic', TEACHING: 'Teaching', FACILITIES: 'Facilities', TRANSPORT: 'Transport', OTHER: 'Other' };
  const cleanSubject = String(subject || '').trim() || (ratings.length ? `Feedback: ${ratings.map((r) => LABEL[r.category]).join(', ')}`.slice(0, 120) : '');
  const cleanMessage = String(message || '').trim();
  if (cleanSubject.length < 3 || cleanSubject.length > 120) throw new HttpError(400, 'Subject must be between 3 and 120 characters.');
  if (ratings.length ? cleanMessage.length > 2000 : (cleanMessage.length < 10 || cleanMessage.length > 2000)) throw new HttpError(400, ratings.length ? 'Comments can be up to 2000 characters.' : 'Feedback must be between 10 and 2000 characters.');

  let student = null, branchId = req.user.branchId;
  if (req.user.role === 'PARENT' || req.user.role === 'STUDENT') {
    const family = await loadFamily(req);
    const studentId = req.body.studentId || (family.students.length === 1 ? family.students[0]._id : null);
    if (!studentId || !ownsStudent(family, studentId)) throw new HttpError(403, 'Choose a student linked to your login.');
    student = family.students.find((item) => String(item._id) === String(studentId));
    if (!student) throw new HttpError(404, 'Student not found.');
    branchId = student.branchId;
  } else {
    const [teacher, login] = await Promise.all([
      Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id branchId').lean(),
      User.findById(req.user._id).select('classIds').lean(),
    ]);
    if (!teacher) throw new HttpError(403, 'Your teacher profile is not linked to this login.');
    branchId = teacher.branchId;
    if (req.body.studentId) {
      if (!mongoose.isValidObjectId(req.body.studentId)) throw new HttpError(400, 'Choose a valid student.');
      student = await Student.findOne({ _id: req.body.studentId, schoolId: req.user.schoolId, branchId }).select('_id classId').lean();
      if (!student) throw new HttpError(404, 'Student not found in your branch.');
      const subjectClassIds = await Subject.distinct('classId', { schoolId: req.user.schoolId, teacherId: teacher._id });
      const assignedClassIds = await ClassRoom.find({ schoolId: req.user.schoolId, $or: [{ classTeacherId: teacher._id }, { _id: { $in: subjectClassIds } }] }).distinct('_id');
      if (![...assignedClassIds, ...(login?.classIds || [])].some((id) => String(id) === String(student.classId))) {
        throw new HttpError(403, 'You can only add student feedback for your assigned classes.');
      }
    }
  }
  const classId = student?.classId || null;
  const feedback = await Feedback.create({
    schoolId: req.user.schoolId,
    branchId,
    reporterUserId: req.user._id,
    reporterRole: req.user.role,
    studentId: student?._id || null,
    classId,
    category,
    rating: Number(rating),
    ratings,
    subject: cleanSubject,
    message: cleanMessage,
    createdBy: req.user._id,
  });
  if (req.user.role === 'PARENT') {
    try {
      const staff = await User.find({
        schoolId: req.user.schoolId,
        isActive: { $ne: false },
        $or: [
          { role: 'SCHOOL_ADMIN' },
          { role: 'TEACHER', branchId },
        ],
      }).select('_id').lean();
      const recipients = [...new Set(staff.map(user => String(user._id)))].filter(id => id !== String(req.user._id));
      if (recipients.length) await Notification.create({
        schoolId: feedback.schoolId,
        branchId: feedback.branchId,
        title: 'New parent feedback',
        body: `${req.user.name || 'A parent'} submitted feedback${feedback.studentId ? ` for ${student?.name || 'a student'}` : ''}: ${cleanSubject}`,
        audience: 'TARGETED',
        recipientUserIds: recipients,
        fromDate: new Date(),
        source: 'FEEDBACK',
        createdBy: req.user._id,
      });
    } catch (error) {
      console.error('[feedback] Could not notify school staff:', error.message);
    }
  }
  res.status(201).json({ success: true, message: 'Feedback sent to the school admin.', data: { item: feedback } });
});

export const reviewFeedback = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Feedback not found.');
  const { status, adminReply } = req.body || {};
  if (!STATUSES.has(status)) throw new HttpError(400, 'Choose Reviewed or Resolved.');
  const reply = String(adminReply || '').trim();
  if (!reply || reply.length > 2000) throw new HttpError(400, 'Add a reply (up to 2000 characters) before saving.');
  const current = await Feedback.findOne({ _id: req.params.id, ...branchFilter(req) }).select('status').lean();
  if (!current) throw new HttpError(404, 'Feedback not found.');
  // Sheet 24 Dec #56: once Resolved, feedback is view-only
  if (current.status === 'RESOLVED') throw new HttpError(409, 'This feedback is resolved and can only be viewed.');
  const feedback = await Feedback.findOneAndUpdate(
    { _id: req.params.id, ...branchFilter(req) },
    { $set: { status, adminReply: reply, reviewedBy: req.user._id, reviewedAt: new Date() } },
    { new: true, runValidators: true },
  );
  if (!feedback) throw new HttpError(404, 'Feedback not found.');
  await Notification.create({
    schoolId: feedback.schoolId,
    branchId: feedback.branchId,
    title: `Feedback ${status.toLowerCase()}`,
    body: `The school admin replied to your feedback: ${reply.slice(0, 220)}`,
    audience: 'TARGETED',
    recipientUserIds: [feedback.reporterUserId],
    fromDate: new Date(),
    source: 'FEEDBACK',
    createdBy: req.user._id,
  });
  res.json({ success: true, message: 'Feedback response saved and the sender was notified.', data: { item: feedback } });
});
