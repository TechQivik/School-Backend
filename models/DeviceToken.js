import mongoose from 'mongoose';

// One row per phone that allowed notifications (Firebase Cloud Messaging token).
// A login can have several phones; a phone token belongs to the last login that registered it.
const schema = new mongoose.Schema({
  token: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', default: null, index: true },
  role: String,
  platform: { type: String, default: 'android' },
  lastSeenAt: { type: Date, default: Date.now },
}, { timestamps: true });

export default mongoose.model('DeviceToken', schema);
