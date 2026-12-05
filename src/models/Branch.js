import mongoose from 'mongoose';
const branchSchema = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  name: { type: String, required: true, trim: true },
  code: { type: String, required: true, uppercase: true, trim: true },
  address: { type: String, trim: true, default: '' },
  city: { type: String, trim: true, default: '' },
  isMain: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
branchSchema.index({ schoolId: 1, code: 1 }, { unique: true });
export default mongoose.model('Branch', branchSchema);
