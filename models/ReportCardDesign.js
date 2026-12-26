import mongoose from 'mongoose';

// One report card design per school: logo, colours and what to show. First made by AI from the logo colours,
// then the School Admin can change anything.
const schema = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, unique: true },
  logo: { type: String, default: '' },          // JPEG data URL (≤ 300 KB), drawn on the report card
  layout: { type: String, enum: ['classic', 'modern', 'minimal'], default: 'modern' },
  primaryColor: { type: String, default: '#1447e6' },
  accentColor: { type: String, default: '#f59e0b' },
  title: { type: String, default: 'Progress Report' },
  subtitle: { type: String, default: '' },        // e.g. motto or address line
  showRank: { type: Boolean, default: true },
  showAttendance: { type: Boolean, default: true },
  showGradeScale: { type: Boolean, default: true },
  showRemarks: { type: Boolean, default: true },
  remarksLabel: { type: String, default: "Class teacher's remarks" },
  signatures: { type: [String], default: ['Class Teacher', 'Principal', 'Parent'] },
  footerNote: { type: String, default: '' },
  aiReason: { type: String, default: '' },        // why the AI chose this design (shown to the admin)
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
export default mongoose.model('ReportCardDesign', schema);
