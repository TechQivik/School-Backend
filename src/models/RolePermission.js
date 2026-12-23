import mongoose from 'mongoose';
// Overrides of the built-in defaults for the TEACHER role.
//   schoolId = null      -> platform default set by the Super Admin (applies to every school)
//   schoolId = <school>  -> that school's own setting, set by its School Admin (wins over the platform default)
const s = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', default: null },
  role: { type: String, enum: ['SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT', 'TEACHER', 'PARENT'], required: true },
  moduleKey: { type: String, required: true },
  actions: [{ type: String, enum: ['view', 'create', 'edit', 'delete'] }],
}, { timestamps: true });
s.index({ schoolId: 1, role: 1, moduleKey: 1 }, { unique: true });
export default mongoose.model('RolePermission', s);
