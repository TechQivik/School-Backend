import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, minlength: 10, select: false },
  role: { type: String, enum: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'PRINCIPAL', 'CORRESPONDENT', 'TEACHER', 'PARENT', 'STUDENT', 'DRIVER', 'TRANSPORT_MANAGER', 'ATTENDANT'], required: true },
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', default: null, index: true },
  branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
  classIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ClassRoom' }],
  isActive: { type: Boolean, default: true },
  lastLoginAt: { type: Date, default: null },
  // forgot password: hash of the one-time reset token and its expiry (the token itself is only in the e-mail)
  resetTokenHash: { type: String, select: false, index: true },
  resetTokenExpires: { type: Date, select: false },
}, { timestamps: true });

userSchema.pre('save', async function () {
  if (this.isModified('password')) this.password = await bcrypt.hash(this.password, 12);
});
userSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};
userSchema.index({ schoolId: 1, role: 1, isActive: 1 });
export default mongoose.model('User', userSchema);
