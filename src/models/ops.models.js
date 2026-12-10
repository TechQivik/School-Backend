import { tenantModel, oid } from './_base.js';

export const Attendance = tenantModel('Attendance', {
  type: { type: String, enum: ['STUDENT', 'STAFF'], required: true },
  date: { type: Date, required: true },
  classId: oid('ClassRoom'),
  records: [{ personId: { type: Object, required: true }, status: { type: String, enum: ['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'LEAVE'], required: true }, remark: String, _id: false }],
}, [[{ schoolId: 1, branchId: 1, type: 1, date: 1, classId: 1 }, { unique: true }]]);

export const Homework = tenantModel('Homework', {
  classId: oid('ClassRoom', { required: true }), subjectId: oid('Subject'), title: { type: String, required: true },
  description: String, dueDate: Date, attachments: [String],
  signatures: [{ studentId: oid('Student'), parentId: oid('Parent'), signedAt: Date, _id: false }], // parent signature
});
export const DailyActivity = tenantModel('DailyActivity', { classId: oid('ClassRoom'), date: { type: Date, default: Date.now }, title: String, notes: String, mediaUrls: [String] });

export const Leave = tenantModel('Leave', {
  applicantType: { type: String, enum: ['STUDENT', 'STAFF'], required: true }, applicantId: { type: Object, required: true },
  applicantName: String, classId: oid('ClassRoom'), academicYearId: oid('AcademicYear'), // filled by the server from the chosen student / staff
  fromDate: { type: Date, required: true }, toDate: { type: Date, required: true }, reason: String,
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' }, decidedBy: oid('User'),
});

export const Exam = tenantModel('Exam', {
  name: { type: String, required: true }, classId: oid('ClassRoom', { required: true }), academicYearId: oid('AcademicYear'),
  term: String, startDate: Date, endDate: Date, published: { type: Boolean, default: false },
  schedule: [{ subjectId: oid('Subject'), date: Date, maxMarks: Number, passMarks: Number, _id: false }],
});
export const Mark = tenantModel('Mark', {
  examId: oid('Exam', { required: true }), studentId: oid('Student', { required: true }),
  subjectId: oid('Subject', { required: true }), marks: { type: Number, min: 0, required: true }, absent: { type: Boolean, default: false },
}, [[{ examId: 1, studentId: 1, subjectId: 1 }, { unique: true }]]);

export const FeeStructure = tenantModel('FeeStructure', {
  name: { type: String, required: true }, classId: oid('ClassRoom'), academicYearId: oid('AcademicYear', { required: true }),
  components: [{ title: String, amount: Number, dueDate: Date, _id: false }],
});
export const FeeInvoice = tenantModel('FeeInvoice', {
  studentId: oid('Student', { required: true }), structureId: oid('FeeStructure'), title: String,
  amount: { type: Number, required: true }, discount: { type: Number, default: 0 }, paid: { type: Number, default: 0 },
  dueDate: Date, status: { type: String, enum: ['UNPAID', 'PARTIAL', 'PAID'], default: 'UNPAID' },
  payments: [{ amount: Number, mode: { type: String, enum: ['CASH', 'UPI', 'CARD', 'ONLINE'] }, ref: String, paidAt: { type: Date, default: Date.now }, receiptNo: String, _id: false }],
});

export const Period = tenantModel('Timetable', { classId: oid('ClassRoom', { required: true }), day: { type: Number, min: 1, max: 7 }, period: Number, startTime: String, endTime: String, subjectId: oid('Subject'), teacherId: oid('Teacher') },
  [[{ schoolId: 1, branchId: 1, classId: 1, day: 1, period: 1 }, { unique: true }]]);

export const TransportRoute = tenantModel('TransportRoute', { name: { type: String, required: true }, vehicleNo: String, driverName: String, driverPhone: String, stops: [String], monthlyFee: Number });
export const Payroll = tenantModel('Payroll', { teacherId: oid('Teacher', { required: true }), month: { type: String, required: true }, basic: Number, allowances: { type: Number, default: 0 }, deductions: { type: Number, default: 0 }, lopDays: { type: Number, default: 0 }, net: Number, status: { type: String, enum: ['DRAFT', 'PAID'], default: 'DRAFT' } },
  [[{ schoolId: 1, teacherId: 1, month: 1 }, { unique: true }]]);
export const InventoryItem = tenantModel('InventoryItem', { name: { type: String, required: true }, category: String, quantity: { type: Number, default: 0 }, minStock: { type: Number, default: 0 }, unit: String });
export const Event = tenantModel('Event', { name: { type: String, required: true }, date: Date, description: String, gallery: [String] });
export const Certificate = tenantModel('Certificate', { studentId: oid('Student', { required: true }), type: { type: String, enum: ['BONAFIDE', 'TC', 'CONDUCT', 'ACHIEVEMENT'], required: true }, serialNo: String, issuedOn: { type: Date, default: Date.now }, data: Object });
export const Portfolio = tenantModel('Portfolio', { studentId: oid('Student', { required: true }), category: String, title: String, description: String, mediaUrls: [String], date: Date });
export const Notification = tenantModel('Notification', { title: { type: String, required: true }, body: String, audience: { type: String, enum: ['ALL', 'PARENTS', 'TEACHERS', 'CLASS'], default: 'ALL' }, classId: oid('ClassRoom'), readBy: [oid('User')] });
export const ChatMessage = tenantModel('ChatMessage', { fromUserId: oid('User', { required: true }), toUserId: oid('User', { required: true }), text: { type: String, required: true } });
export const Meeting = tenantModel('Meeting', { title: { type: String, required: true }, scheduledAt: Date, link: String, audience: String });
