import mongoose from 'mongoose';

// One row per user per day per AI feature: used for daily limits and the usage report.
const schema = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: String,
  day: { type: String, required: true }, // YYYY-MM-DD (India time)
  feature: { type: String, required: true },
  count: { type: Number, default: 0 },
}, { timestamps: true });
schema.index({ schoolId: 1, day: 1 });
schema.index({ userId: 1, day: 1, feature: 1 }, { unique: true });

export default mongoose.model('AiUsage', schema);
