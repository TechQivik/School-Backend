import mongoose from 'mongoose';
import { tenantModel, oid } from './_base.js';
import { BOARDS } from '../config/modules.js';

export const AcademicYear = tenantModel('AcademicYear', {
  name: { type: String, required: true }, // 2026-27
  startDate: { type: Date, required: true }, endDate: { type: Date, required: true },
  isCurrent: { type: Boolean, default: false },
}, [[{ schoolId: 1, branchId: 1, name: 1 }, { unique: true }]]);

// Board lives on the class, so one school can run Matric + CBSE side by side.
export const ClassRoom = tenantModel('ClassRoom', {
  name: { type: String, required: true },    // "Grade 5"
  section: { type: String, default: 'A' },
  board: { type: String, enum: BOARDS, required: true },
  academicYearId: oid('AcademicYear', { required: true }),
  classTeacherId: oid('Teacher'),
  capacity: { type: Number, default: 40 },
  group: String,   // 11th / 12th only: a name from the Group master (Bio-Maths, Computer Science ...)
}, [[{ schoolId: 1, branchId: 1, academicYearId: 1, name: 1, section: 1 }, { unique: true }]]);

export const Subject = tenantModel('Subject', {
  name: { type: String, required: true }, code: String,
  classId: oid('ClassRoom'), teacherId: oid('Teacher'), maxMarks: { type: Number, default: 100 },
});

export const Student = tenantModel('Student', {
  admissionNo: { type: String, required: true },
  name: { type: String, required: true },
  parentName: String, parentOccupation: String, guardianName: String, parentPhone: String,
  dob: Date, gender: { type: String, enum: ['MALE', 'FEMALE', 'OTHER'] },
  classId: oid('ClassRoom', { required: true }), rollNo: String,
  parentIds: [oid('Parent')],
  status: { type: String, enum: ['ACTIVE', 'TC_ISSUED', 'ALUMNI', 'REJECTED'], default: 'ACTIVE' },
  address: String, bloodGroup: String, photoUrl: String, transportRouteId: oid('TransportRoute'), transportStop: String,   // the child's bus stop (one of the route's stops) = pickup point
  // Transport assignment (only students with a route and not suspended are tracked). Fee is a separate setting from using the bus.
  transportRequired: Boolean, transportDropStop: String,   // drop point for the evening trip (blank = same as pickup)
  transportFeeApplicable: { type: Boolean, default: true }, transportFeeAmount: Number,   // own amount (e.g. by distance); blank = route fee
  transportStatus: { type: String, enum: ['ACTIVE', 'SUSPENDED'], default: 'ACTIVE' },
  userId: oid('User'), // the student's own app login (optional)
  // Government records (UDISE+ / APAAR). Aadhaar is never stored in full: only the last 4 digits.
  apaarId: String, penNo: String, aadhaarLast4: String, motherName: String, fatherName: String,
  socialCategory: { type: String, enum: ['GENERAL', 'SC', 'ST', 'OBC', 'EWS', ''] }, religion: String, motherTongue: String,
  cwsn: Boolean, disabilityType: String, bpl: Boolean, minority: Boolean, nationality: String, admissionDate: Date, previousSchool: String,
  faceDescriptor: { type: [Number], select: false },   // face attendance: 128 numbers made on the phone from the profile photo (not the photo itself)
  faceDescriptors: { type: [[Number]], select: false },   // up to 5 face samples (better matching); faceDescriptor = the first one
}, [[{ schoolId: 1, admissionNo: 1 }, { unique: true }]]);

export const Teacher = tenantModel('Teacher', {
  name: { type: String, required: true }, staffId: { type: String, required: true },
  staffCategory: { type: String, enum: ['TEACHER', 'OFFICE_STAFF'], default: 'TEACHER' }, photoUrl: String,
  phone: String, email: String, qualification: String, joiningDate: Date,
  experienceYears: { type: Number, min: 0 }, previousInstitutionCertificates: [{ certificateId: oid('TeacherDocument'), name: String, institution: String, year: Number, fileName: String, contentType: String, documentUrl: String }],
  guardianName: String, guardianPhone: String, maritalStatus: { type: String, enum: ['MARRIED', 'UNMARRIED'] },
  employmentStatus: { type: String, enum: ['WORKING', 'NOTICE_PERIOD', 'RELIEVED'], default: 'WORKING' }, noticePeriodDays: { type: Number, min: 0 },
  basicSalary: { type: Number, default: 0 }, salaryAllowances: { type: Number, default: 0 }, salaryDeductions: { type: Number, default: 0 }, userId: oid('User'),
  // Payroll (standard): allowances, statutory deductions and bank details for the payslip
  hra: { type: Number, default: 0 }, da: { type: Number, default: 0 }, pfApplicable: { type: Boolean, default: false }, esiApplicable: { type: Boolean, default: false },
  professionalTax: { type: Number, default: 0 }, tdsMonthly: { type: Number, default: 0 },
  bankName: String, bankAccountNo: String, ifsc: String, pan: String, uan: String, esiNo: String,
  faceDescriptor: { type: [Number], select: false },
  faceDescriptors: { type: [[Number]], select: false },
  showOnWebsite: { type: Boolean, default: false }, websiteRole: String, websiteOrder: Number,   // school website Faculty section
}, [[{ schoolId: 1, staffId: 1 }, { unique: true }]]);
export const TeacherDocument = tenantModel('TeacherDocument', {
  teacherId: oid('Teacher', { required: true }),
  name: { type: String, required: true }, institution: String, year: Number,
  fileName: { type: String, required: true }, contentType: { type: String, required: true },
  content: { type: Buffer, required: true },
});

export const Parent = tenantModel('Parent', {
  name: { type: String, required: true }, phone: { type: String, required: true }, email: String,
  occupation: String, guardianName: String, studentIds: [oid('Student')], userId: oid('User'),
});

export const Admission = tenantModel('Admission', {
  applicantName: { type: String, required: true }, photoUrl: String, dob: Date, appliedClass: String, appliedGroup: String,
  parentName: String, parentOccupation: String, guardianName: String, phone: String, source: { type: String, enum: ['OFFLINE', 'ONLINE', 'WEBSITE'], default: 'OFFLINE' },
  // online application form
  applicationNo: String, gender: String, email: String, address: String, previousSchool: String, motherName: String, fatherName: String, apaarId: String, remarks: String,
  consentAt: Date, consentVersion: String, consentIp: String,
  status: { type: String, enum: ['APPLIED', 'SHORTLISTED', 'APPROVED', 'REJECTED', 'ENROLLED'], default: 'APPLIED' },
  studentId: oid('Student'),
});

// Group master (11th / 12th streams). One list per school, shared by every branch.
export const GROUP_DEFAULTS = ['Bio-Maths', 'Computer Science', 'Pure Science', 'Accounts', 'History'];
export const StudentGroup = mongoose.model('StudentGroup', new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  name: { type: String, required: true, trim: true },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true }).index({ schoolId: 1, name: 1 }, { unique: true }));
