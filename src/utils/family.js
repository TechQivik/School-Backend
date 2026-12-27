// Parents and students may only see records about their own children / themselves.
//
// A PARENT login is linked to a Parent record (Parent.userId), and that Parent is listed in
// Student.parentIds of each child. A STUDENT login is linked through Student.userId.
import { Parent, Student } from '../models/academic.models.js';

export const FAMILY_ROLES = ['PARENT', 'STUDENT'];
export const isFamily = (req) => FAMILY_ROLES.includes(req.user?.role);

/** Loads (once per request) the children a parent or student login may see. */
export async function loadFamily(req) {
  if (req.family !== undefined) return req.family;
  if (!isFamily(req)) return (req.family = null);
  const schoolId = req.user.schoolId;
  let parent = null;
  let students = [];
  if (req.user.role === 'PARENT') {
    parent = await Parent.findOne({ schoolId, userId: req.user._id }).lean();
    if (parent) students = await Student.find({ schoolId, parentIds: parent._id, status: 'ACTIVE' }).select('name admissionNo classId rollNo branchId schoolId').lean();
  } else {
    students = await Student.find({ schoolId, userId: req.user._id, status: 'ACTIVE' }).select('name admissionNo classId rollNo branchId schoolId').lean();
  }
  const studentIds = students.map((s) => s._id);
  const classIds = [...new Map(students.filter((s) => s.classId).map((s) => [String(s.classId), s.classId])).values()];
  return (req.family = { parent, students, studentIds, classIds });
}

/** Leave.applicantId is stored as sent by the client (string or ObjectId), so match both forms. */
const idsAnyForm = (ids) => [...ids, ...ids.map(String)];

/**
 * Extra MongoDB filter for a module when the user is a parent or student.
 * Returns null when the module is school-wide (events, transport, meetings) and needs no extra filter.
 */
export function familyFilter(path, family, role, userId) {
  const { studentIds = [], classIds = [] } = family || {};
  switch (path) {
    case 'students':
      return { _id: { $in: studentIds } };
    case 'homework':
    case 'daily-activities':
    case 'timetable':
      return { classId: { $in: classIds } };
    case 'exams':
      return { $or: [{ classId: { $in: classIds } }, { classIds: { $in: classIds } }] };
    case 'fee-invoices':
    case 'portfolio':
    case 'extra-curricular':
    case 'certificates':
      return { studentId: { $in: studentIds } };
    case 'leaves':
      return { applicantType: 'STUDENT', applicantId: { $in: idsAnyForm(studentIds) } };
    case 'notifications':
      return {
        $or: [
          { audience: 'ALL' },
          ...(role === 'PARENT' ? [{ audience: 'PARENTS' }] : [{ audience: 'STUDENTS' }]),
          { audience: 'CLASS', classId: { $in: classIds } },
          ...(userId ? [{ audience: 'TARGETED', recipientUserIds: userId }] : []),
        ],
      };
    default:
      return null;
  }
}

/** True when the given student id belongs to this family. */
export const ownsStudent = (family, studentId) => !!family && family.studentIds.some((id) => String(id) === String(studentId));
