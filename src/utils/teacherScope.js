// Which classes a teacher login looks after: class teacher + subject classes + classes ticked in User accounts.
import { ClassRoom, Subject, Teacher } from '../models/academic.models.js';
import User from '../models/User.js';
import { isSchoolAdminRole } from './roles.js';

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sameEmail = (email) => ({ $regex: `^\\s*${esc(String(email).trim())}\\s*$`, $options: 'i' });

/**
 * The Teacher record of the signed-in teacher. Linked by Teacher.userId; if that link is missing (teacher record
 * added after the login, or the email was typed differently), it is found by email (any capitals) and linked now.
 */
export async function teacherProfile(req) {
  if (req._teacherProfile !== undefined) return req._teacherProfile;
  const schoolId = req.user.schoolId;
  let t = await Teacher.findOne({ schoolId, userId: req.user._id }).select('_id name branchId email staffId staffCategory').lean();
  if (!t && req.user.email) {
    t = await Teacher.findOne({ schoolId, email: sameEmail(req.user.email), userId: { $in: [null, undefined] } }).select('_id name branchId email staffId staffCategory').lean();
    if (t) await Teacher.updateOne({ _id: t._id, schoolId }, { $set: { userId: req.user._id } });
  }
  return (req._teacherProfile = t || null);
}

/**
 * Teacher record id -> app login, for every given teacher. Uses Teacher.userId, else an active TEACHER login of the
 * school with the same email (any capitals) – and links it for next time.
 */
export async function teacherLogins(schoolId, teacherIds) {
  const ids = [...new Set((teacherIds || []).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const teachers = await Teacher.find({ schoolId, _id: { $in: ids } }).select('name email userId staffCategory').lean();
  const out = new Map();
  const needEmail = [];
  for (const t of teachers) {
    if (t.staffCategory === 'OFFICE_STAFF') continue;
    if (t.userId) out.set(String(t._id), { teacherId: t._id, userId: t.userId, name: t.name });
    else if (t.email) needEmail.push(t);
  }
  if (needEmail.length) {
    const users = await User.find({ schoolId, role: 'TEACHER', isActive: { $ne: false } }).select('email name').lean();
    const byEmail = new Map(users.map((u) => [String(u.email || '').trim().toLowerCase(), u]));
    for (const t of needEmail) {
      const u = byEmail.get(String(t.email).trim().toLowerCase());
      if (!u) continue;
      out.set(String(t._id), { teacherId: t._id, userId: u._id, name: t.name });
      await Teacher.updateOne({ _id: t._id, schoolId, userId: { $in: [null, undefined] } }, { $set: { userId: u._id } });
    }
  }
  return out;
}

/** Class ids (strings) the signed-in teacher may see. School Admin: null = every class. */
export async function teacherClassIds(req) {
  if (isSchoolAdminRole(req.user)) return null;
  if (req.user.role !== 'TEACHER') return [];
  const [teacher, login] = await Promise.all([teacherProfile(req), User.findById(req.user._id).select('classIds').lean()]);
  if (teacher?.staffCategory === 'OFFICE_STAFF') return [];
  let ids = (login?.classIds || []).map(String);
  if (teacher) {
    const subjectClassIds = await Subject.distinct('classId', { schoolId: req.user.schoolId, teacherId: teacher._id });
    const own = await ClassRoom.find({ schoolId: req.user.schoolId, $or: [{ classTeacherId: teacher._id }, { _id: { $in: subjectClassIds } }] }).distinct('_id');
    ids = [...ids, ...own.map(String)];
  }
  return [...new Set(ids)];
}

export async function canSeeClass(req, classId) {
  const ids = await teacherClassIds(req);
  return ids === null || ids.includes(String(classId));
}
