import mongoose from 'mongoose';
// Per-teacher access, set by the Super Admin / School Admin for one academic year.
// When a teacher has rows for the school's CURRENT academic year, those rows replace the Teacher role settings for that login:
// a module with "view" ticked shows in the teacher's menu, a module with no actions is hidden and blocked.
const s = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  academicYearId: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicYear', required: true },
  moduleKey: { type: String, required: true },
  actions: [{ type: String, enum: ['view', 'create', 'edit', 'delete'] }],
}, { timestamps: true });
s.index({ userId: 1, academicYearId: 1, moduleKey: 1 }, { unique: true });
export default mongoose.model('UserPermission', s);
