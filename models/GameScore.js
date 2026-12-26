import mongoose from 'mongoose';

// Weekly learning-game points per student (Play & Learn class leaderboard).
const schema = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  classId: { type: mongoose.Schema.Types.ObjectId, ref: 'ClassRoom', index: true },
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  name: { type: String, default: '' },           // display name only: first name + last initial
  week: { type: String, required: true },         // Monday of the week, YYYY-MM-DD (India time)
  points: { type: Number, default: 0 },
  games: { type: Number, default: 0 },
  day: String,                                    // for the daily cap
  dayPoints: { type: Number, default: 0 },
}, { timestamps: true });
schema.index({ studentId: 1, week: 1 }, { unique: true });
schema.index({ schoolId: 1, classId: 1, week: 1, points: -1 });
export default mongoose.model('GameScore', schema);
