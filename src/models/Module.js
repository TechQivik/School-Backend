import mongoose from 'mongoose';

const moduleSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  isActive: { type: Boolean, default: true },
  isDeleted: { type: Boolean, default: false },
  sortOrder: { type: Number, default: 0 },
  screens: [{
    key: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    _id: false,
  }],
}, { timestamps: true });

export default mongoose.model('Module', moduleSchema);
