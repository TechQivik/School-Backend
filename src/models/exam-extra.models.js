import { tenantModel, oid } from './_base.js';

// Teacher remark per student per exam (printed on the report card).
export const ExamRemark = tenantModel('ExamRemark', {
  examId: oid('Exam', { required: true }), studentId: oid('Student', { required: true }), remark: { type: String, default: '' }, updatedBy: oid('User'),
}, [[{ examId: 1, studentId: 1 }, { unique: true }]]);

export const ReportCardAcknowledgement = tenantModel('ReportCardAcknowledgement', {
  examId: oid('Exam', { required: true }), studentId: oid('Student', { required: true }),
  parentUserId: oid('User', { required: true }), parentName: { type: String, required: true },
  acknowledgedAt: { type: Date, default: Date.now },
  // Parent's signature: a typed name (TYPED), or a drawn / uploaded signature saved as a small JPEG (DRAWN / IMAGE).
  signatureType: { type: String, enum: ['TYPED', 'DRAWN', 'IMAGE'] },
  signatureName: { type: String, trim: true, maxlength: 60 },
  signatureImage: String,
  signedAt: Date,
}, [[{ examId: 1, studentId: 1, parentUserId: 1 }, { unique: true }]]);

// Chapter text taken from an uploaded textbook PDF (the file itself is not stored – only its text).
export const ChapterMaterial = tenantModel('ChapterMaterial', {
  classId: oid('ClassRoom'), subjectId: oid('Subject'),
  chapter: { type: String, required: true },     // e.g. "Chapter 3 – Fractions"
  fileName: String, pages: Number, chars: Number,
  text: { type: String, required: true },
  source: { type: String, enum: ['TEXT', 'AI_READ'], default: 'TEXT' }, // AI_READ = scanned PDF read by AI
});

// A question paper built by a teacher from AI questions (and their own).
export const QuestionPaper = tenantModel('QuestionPaper', {
  title: { type: String, required: true }, classId: oid('ClassRoom'), subjectId: oid('Subject'), examId: oid('Exam'),
  durationMinutes: Number, instructions: String, chapterIds: [oid('ChapterMaterial')],
  sections: [{ title: String, questions: [{ type: { type: String }, question: String, options: [String], answer: String, marks: Number, chapter: String, _id: false }], _id: false }],
  totalMarks: Number,
});
