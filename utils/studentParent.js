import { Parent, Student } from '../models/academic.models.js';

export async function syncStudentParent(student, previous) {
  const oldPhone = String(previous?.parentPhone || '').trim();
  const phone = String(student.parentPhone || '').trim();
  if (oldPhone && oldPhone !== phone) {
    const oldParent = await Parent.findOne({ schoolId: student.schoolId, phone: oldPhone });
    if (oldParent) {
      oldParent.studentIds = oldParent.studentIds.filter((id) => String(id) !== String(student._id));
      await oldParent.save();
      await Student.updateOne({ _id: student._id, schoolId: student.schoolId }, { $pull: { parentIds: oldParent._id } });
    }
  }
  if (!phone || !student.parentName) return;
  const parent = await Parent.findOneAndUpdate(
    { schoolId: student.schoolId, phone },
    { $set: { name: student.parentName, occupation: student.parentOccupation || '', guardianName: student.guardianName || '' },
      $addToSet: { studentIds: student._id }, $setOnInsert: { branchId: student.branchId, createdBy: student.createdBy } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  await Student.updateOne({ _id: student._id, schoolId: student.schoolId }, { $addToSet: { parentIds: parent._id } });
}
