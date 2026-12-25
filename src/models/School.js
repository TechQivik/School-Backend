import mongoose from 'mongoose';

const schoolSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 180 },
  code: { type: String, required: true, uppercase: true, trim: true, unique: true },
  email: { type: String, lowercase: true, trim: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  address: { type: String, trim: true, default: '' },
  // school gate on the map: bus trips to school end here (set by the admin or the driver)
  location: { lat: Number, lng: Number },
  city: { type: String, trim: true, default: '' },
  state: { type: String, trim: true, default: '' },
  country: { type: String, trim: true, default: 'India' },
  theme: { type: String, enum: ['BLUE', 'GREEN', 'VIOLET', 'ROSE', 'AMBER'], default: 'BLUE' },
  logoUrl: { type: String, default: '' },
  branding: {
    buttonColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    textColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    backgroundColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    modalBackgroundColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    modalTextColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
    modalButtonColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/, default: '' },
  },
  status: { type: String, enum: ['ACTIVE', 'PENDING', 'SUSPENDED'], default: 'PENDING', index: true },
  chatSettings: {
    enabled: { type: Boolean, default: true },
    parentTeacherEnabled: { type: Boolean, default: true },
    parentSchoolEnabled: { type: Boolean, default: true },
  },
  leaveSettings: {
    duplicateBlockTypes: { type: [String], enum: ['LEAVE', 'OD'], default: ['LEAVE', 'OD'] },
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
export default mongoose.model('School', schoolSchema);
