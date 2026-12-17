// Which classes a teacher login looks after: class teacher + subject classes + classes ticked in User accounts.
import { ClassRoom, Subject, Teacher } from '../models/academic.models.js';
import User from '../models/User.js';

export async function teacherProfile(req) {
  if (req._teacherProfile !== undefined) return req._teacherProfile;
  return (req._teacherProfile = await Teacher.findOne({ schoolId: req.user.schoolId, userId: req.user._id }).select('_id name branchId').lean());
}

/** Class ids (strings) the signed-in teacher may see. School Admin: null = every class. */
export async function teacherClassIds(req) {
  if (req.user.role === 'SCHOOL_ADMIN') return null;
  if (req.user.role !== 'TEACHER') return [];
  const [teacher, login] = await Promise.all([teacherProfile(req), User.findById(req.user._id).select('classIds').lean()]);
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
