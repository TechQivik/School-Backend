import { tenantModel, oid } from './_base.js';

export const Attendance = tenantModel('Attendance', {
  type: { type: String, enum: ['STUDENT', 'STAFF'], required: true },
  date: { type: Date, required: true },
  classId: oid('ClassRoom'),
  // forenoon / afternoon are PRESENT or ABSENT; status is derived (PRESENT = both, ABSENT = neither, PARTIAL = one). LATE / HALF_DAY / LEAVE are legacy.
  records: [{ personId: { type: Object, required: true }, forenoon: { type: String, enum: ['PRESENT', 'ABSENT'] }, afternoon: { type: String, enum: ['PRESENT', 'ABSENT'] }, status: { type: String, enum: ['PRESENT', 'ABSENT', 'PARTIAL', 'LATE', 'HALF_DAY', 'LEAVE'], required: true }, remark: String, _id: false }],
  updatedBy: oid('User'),
  // who saved the sheet and when; each edit lists the people whose attendance changed (last 50 saves kept)
  history: [{ at: Date, byId: oid('User'), byName: String, action: { type: String, enum: ['CREATED', 'UPDATED'] }, changes: [{ personId: Object, name: String, from: String, to: String, _id: false }], _id: false }],
}, [[{ schoolId: 1, branchId: 1, type: 1, date: 1, classId: 1 }, { unique: true }]]);

export const Homework = tenantModel('Homework', {
  classId: oid('ClassRoom', { required: true }), subjectId: oid('Subject'), assignedTeacherId: oid('Teacher'), title: { type: String, required: true },
  description: String, dueDate: Date, attachments: [String], notificationId: oid('Notification'),
  signatures: [{ studentId: oid('Student'), parentId: oid('Parent'), signedAt: Date, _id: false }], // parent signature
});
export const DailyActivity = tenantModel('DailyActivity', { classId: oid('ClassRoom'), date: { type: Date, default: Date.now }, title: String, notes: String, mediaUrls: [String] });

export const Leave = tenantModel('Leave', {
  applicantType: { type: String, enum: ['STUDENT', 'STAFF'], required: true }, applicantId: { type: Object, required: true },
  leaveType: { type: String, enum: ['LEAVE', 'OD', 'PERMISSION'], default: 'LEAVE' },
  applicantName: String, classId: oid('ClassRoom'), academicYearId: oid('AcademicYear'), // filled by the server from the chosen student / staff
  fromDate: { type: Date, required: true }, toDate: { type: Date, required: true }, reason: String,
  fromTime: String, toTime: String, durationHours: { type: Number, min: 0 },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' }, decidedBy: oid('User'),
});

export const Exam = tenantModel('Exam', {
  name: { type: String, required: true }, classId: oid('ClassRoom', { required: true }), classIds: [oid('ClassRoom')], academicYearId: oid('AcademicYear'),
  term: String, startDate: Date, endDate: Date, published: { type: Boolean, default: false },
  schedule: [{ subjectId: oid('Subject'), date: Date, startTime: String, endTime: String, maxMarks: Number, passMarks: Number, _id: false }],
});
export const Mark = tenantModel('Mark', {
  examId: oid('Exam', { required: true }), studentId: oid('Student', { required: true }),
  subjectId: oid('Subject', { required: true }), marks: { type: Number, min: 0, required: true }, absent: { type: Boolean, default: false },
}, [[{ examId: 1, studentId: 1, subjectId: 1 }, { unique: true }]]);

export const FeeStructure = tenantModel('FeeStructure', {
  name: { type: String, required: true }, classId: oid('ClassRoom'), classIds: [oid('ClassRoom')], academicYearId: oid('AcademicYear', { required: true }),
  components: [{ title: String, amount: Number, dueDate: Date, _id: false }],
});
export const FeeInvoice = tenantModel('FeeInvoice', {
  studentId: oid('Student', { required: true }), structureId: oid('FeeStructure'), title: String,
  classId: oid('ClassRoom'),                         // the student's class when the invoice was made (class-wise lists)
  dueNotificationId: oid('Notification'),
  category: { type: String, enum: ['FEES', 'TRANSPORT'], default: 'FEES' }, routeId: oid('TransportRoute'),
  amount: { type: Number, required: true }, discount: { type: Number, default: 0 }, paid: { type: Number, default: 0 },
  dueDate: Date, status: { type: String, enum: ['UNPAID', 'PARTIAL', 'PAID'], default: 'UNPAID' },
  payments: [{ amount: Number, mode: { type: String, enum: ['CASH', 'UPI', 'CARD', 'ONLINE'] }, ref: String, paidAt: { type: Date, default: Date.now }, receiptNo: String,
    approvalStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'APPROVED' }, reportedBy: oid('User'), approvedBy: oid('User'), approvedAt: Date }],
});

export const Period = tenantModel('Timetable', { classId: oid('ClassRoom', { required: true }), day: { type: Number, min: 1, max: 7 }, period: Number, startTime: String, endTime: String, subjectId: oid('Subject'), teacherId: oid('Teacher') },
  [[{ schoolId: 1, branchId: 1, classId: 1, day: 1, period: 1 }, { unique: true }]]);

export const TransportRoute = tenantModel('TransportRoute', {
  name: { type: String, required: true }, vehicleNo: String, driverName: String, driverPhone: String, stops: [String],
  billingType: { type: String, enum: ['MONTHLY', 'TERM'], default: 'MONTHLY' }, monthlyFee: Number, termFee: Number,
  // Live tracking: the driver's login, and the map place of each stop (stops = names in pick-up order)
  driverUserId: oid('User'),
  stopPoints: [{ name: String, lat: Number, lng: Number, pickupTime: String, dropTime: String, _id: false }],
  // Trip start times ('HH:MM', India time). The server reminds the driver (5 and 10 min late) and alerts the admin (10 min late).
  morningStart: String, eveningStart: String,
  routeNumber: String, startPoint: String, endPoint: String, distanceKm: Number, durationMin: Number,
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
  // How the morning trip begins: A = driver starts at school, B = from home / parking, C = driver first comes to school to collect the vehicle
  startWorkflow: { type: String, enum: ['FROM_SCHOOL', 'FROM_CURRENT', 'COLLECT_AT_SCHOOL'], default: 'FROM_SCHOOL' },
  runDays: { type: String, enum: ['MON_SAT', 'MON_FRI', 'EVERY_DAY'], default: 'MON_SAT' },
  // Transport Logistics add-on: the vehicle (Logistics → Vehicles), the attendant's login, shift and academic year
  vehicleId: oid('Vehicle'), attendantUserId: oid('User'),
  shift: { type: String, enum: ['MORNING', 'EVENING', 'BOTH'], default: 'BOTH' }, academicYearId: oid('AcademicYear'),
});
// One bus trip (morning to school / evening from school). The driver's phone sends GPS points; parents see the last one.
export const TransportTrip = tenantModel('TransportTrip', {
  routeId: oid('TransportRoute', { required: true }), driverUserId: oid('User'),
  direction: { type: String, enum: ['TO_SCHOOL', 'FROM_SCHOOL'], required: true },
  status: { type: String, enum: ['ACTIVE', 'ENDED'], default: 'ACTIVE' },
  startedAt: Date, endedAt: Date, endReason: String, reachedSchoolAt: Date,
  last: { lat: Number, lng: Number, speed: Number, heading: Number, accuracy: Number, at: Date, _id: false },
  speedKmh: Number,              // smoothed speed used for the ETA
  nextStopIndex: { type: Number, default: 0 },
  passedStops: [String], alertedStops: [String],
  path: [{ lat: Number, lng: Number, at: Date, _id: false }],
  scheduledAt: Date, lateMin: Number,   // the route's start time for this trip, and how late it started (minutes)
  allStopsPassedAt: Date,               // evening trip: when the last stop was passed (trip ends by itself 10 min later)
  workflow: String,   // the route's start workflow when the trip began
  // TO_SCHOOL_FOR_VEHICLE (driver going to school to collect the vehicle, no parent alerts) → AT_SCHOOL → VEHICLE_COLLECTED → ROUTE (pickup / drop) → COMPLETED
  phase: { type: String, enum: ['TO_SCHOOL_FOR_VEHICLE', 'AT_SCHOOL', 'VEHICLE_COLLECTED', 'ROUTE', 'COMPLETED'], default: 'ROUTE' },
  reachedSchoolForVehicleAt: Date, vehicleCollectedAt: Date, routeStartedAt: Date, pickupCompletedAt: Date, leftSchool: Boolean,
}, [[{ schoolId: 1, routeId: 1, status: 1 }], [{ schoolId: 1, status: 1 }]]);
// One scheduled trip on one day: reminders sent, and whether it started (and how late) or was missed. Used for the punctuality report.
export const TransportCheck = tenantModel('TransportCheck', {
  routeId: oid('TransportRoute', { required: true }), date: { type: String, required: true },   // YYYY-MM-DD (India)
  direction: { type: String, enum: ['TO_SCHOOL', 'FROM_SCHOOL'], required: true }, scheduledAt: Date,
  driverUserId: oid('User'), driverReminders: { type: Number, default: 0 }, adminAlertAt: Date,
  tripId: oid('TransportTrip'), startedAt: Date, lateMin: Number, missed: { type: Boolean, default: false },
}, [[{ schoolId: 1, routeId: 1, date: 1, direction: 1 }, { unique: true }], [{ schoolId: 1, date: 1 }]]);
export const Payroll = tenantModel('Payroll', { teacherId: oid('Teacher', { required: true }), teacherName: String, staffId: String, monthDays: Number, month: { type: String, required: true }, basic: Number, allowances: { type: Number, default: 0 }, deductions: { type: Number, default: 0 }, lopDays: { type: Number, default: 0 }, net: Number,
  hra: Number, da: Number, otherAllowances: Number, gross: Number, earned: Number, paidDays: Number, pf: Number, esi: Number, pt: Number, tds: Number, totalDeductions: Number, employerPf: Number, employerEsi: Number, paidAt: Date, designation: String, status: { type: String, enum: ['DRAFT', 'PAID'], default: 'DRAFT' } },
  [[{ schoolId: 1, teacherId: 1, month: 1 }, { unique: true }]]);
export const InventoryItem = tenantModel('InventoryItem', { name: { type: String, required: true }, category: String, quantity: { type: Number, default: 0 }, minStock: { type: Number, default: 0 }, unit: String });
// type HOLIDAY marks school holidays (shown on the parents' calendar and attendance); endDate for events that run several days.
export const Event = tenantModel('Event', { name: { type: String, required: true }, type: { type: String, enum: ['EVENT', 'HOLIDAY'], default: 'EVENT' }, date: Date, endDate: Date, classIds: [oid('ClassRoom')], participatingSchool: String, description: String, gallery: [String] });
export const Certificate = tenantModel('Certificate', { studentId: oid('Student', { required: true }), type: { type: String, enum: ['BONAFIDE', 'TC', 'CONDUCT', 'ACHIEVEMENT'], required: true }, serialNo: String, issuedOn: { type: Date, default: Date.now }, remark: String, data: Object });
export const Portfolio = tenantModel('Portfolio', { studentId: oid('Student', { required: true }), classId: oid('ClassRoom'), category: String, title: String, description: String, mediaUrls: [String], date: Date, participatingSchool: String });
export const Notification = tenantModel('Notification', { title: { type: String, required: true }, body: String, audience: { type: String, enum: ['ALL', 'PARENTS', 'TEACHERS', 'STUDENTS', 'CLASS', 'TARGETED'], default: 'ALL' }, classId: oid('ClassRoom'), readBy: [oid('User')],
  fromDate: Date, toDate: Date,      // shown / pushed to parents, teachers and students only between these dates (blank = always)
  recipientUserIds: [oid('User')],
  reminderKey: String,
  source: String,
  invoiceIds: [oid('FeeInvoice')],   // fee notices: the invoices they are about (deleted with the invoice)
  pushedAt: Date }, [[{ schoolId: 1, reminderKey: 1 }, { unique: true, partialFilterExpression: { reminderKey: { $type: 'string' } } }]]); // pushedAt = when sent to phones
export const Feedback = tenantModel('Feedback', {
  reporterUserId: oid('User', { required: true }),
  reporterRole: { type: String, enum: ['PARENT', 'STUDENT', 'TEACHER'], required: true },
  studentId: oid('Student'),
  classId: oid('ClassRoom'),
  // GENERAL = one submission that rates several categories (see ratings); rating is then their average
  category: { type: String, enum: ['ACADEMIC', 'TEACHING', 'FACILITIES', 'TRANSPORT', 'OTHER', 'GENERAL'], required: true },
  rating: { type: Number, min: 1, max: 5, required: true },
  ratings: [{ category: { type: String, enum: ['ACADEMIC', 'TEACHING', 'FACILITIES', 'TRANSPORT', 'OTHER'] }, rating: { type: Number, min: 1, max: 5 }, remark: { type: String, trim: true, maxlength: 500 }, _id: false }],
  subject: { type: String, required: true, trim: true, maxlength: 120 },
  message: { type: String, trim: true, maxlength: 2000, default: '' },
  status: { type: String, enum: ['OPEN', 'REVIEWED', 'RESOLVED'], default: 'OPEN' },
  adminReply: { type: String, trim: true, maxlength: 2000 },
  reviewedBy: oid('User'),
  reviewedAt: Date,
});
export const ChatMessage = tenantModel('ChatMessage', { fromUserId: oid('User', { required: true }), toUserId: oid('User', { required: true }), text: { type: String, required: true } });
export const Meeting = tenantModel('Meeting', { title: { type: String, required: true }, scheduledAt: Date, link: String, audience: { type: String, enum: ['ALL', 'PARENTS', 'TEACHERS', 'STUDENTS'], default: 'ALL' }, notificationId: oid('Notification') });
export const ExtraSession = tenantModel('ExtraSession', {
  category: { type: String, enum: ['ACADEMIC', 'NON_ACADEMIC'], required: true },
  name: { type: String, required: true, trim: true },
  classIds: [oid('ClassRoom')],
  studentIds: [oid('Student')],
  staffId: oid('Teacher'),
  daysOfWeek: [{ type: String, enum: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] }],
  startTime: { type: String, required: true },
  endTime: { type: String, required: true },
  durationMinutes: { type: Number, min: 1, required: true },
  status: { type: String, enum: ['ACTIVE', 'CANCELLED'], default: 'ACTIVE' },
});
export const Visitor = tenantModel('Visitor', {
  name: { type: String, required: true, trim: true }, phone: String, purpose: { type: String, required: true },
  personToVisit: String, visitedStaffId: oid('Teacher'), entryAt: Date, exitAt: Date, status: { type: String, enum: ['EXPECTED', 'ON_CAMPUS', 'CHECKED_OUT'], default: 'EXPECTED' },
  history: [{ action: String, at: Date, by: oid('User'), note: String, _id: false }],
});
export const GatePass = tenantModel('GatePass', {
  studentId: oid('Student', { required: true }), classId: oid('ClassRoom'), reason: { type: String, required: true },
  requestedAt: { type: Date, default: Date.now }, status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
  decidedBy: oid('User'), decidedAt: Date, decisionNote: String, exitAt: Date, returnAt: Date,
});
export const MaintenanceRequest = tenantModel('MaintenanceRequest', {
  location: { type: String, required: true }, category: { type: String, required: true },
  description: { type: String, required: true }, assignedStaffId: oid('Teacher'),
  status: { type: String, enum: ['PENDING', 'IN_PROGRESS', 'COMPLETED'], default: 'PENDING' },
  resolutionNotes: String, completedAt: Date,
  startDate: Date,   // the day the request was created (older requests: shown from createdAt)
  history: [{ status: String, at: Date, by: oid('User'), note: String, _id: false }],
});

// Extra-curricular: one record per student per activity / event they took part in.
export const EXTRA_CATEGORIES = ['SPORTS', 'ARTS', 'MUSIC', 'DANCE', 'CLUBS', 'NCC_NSS', 'COMPETITION', 'OTHER'];
export const EXTRA_LEVELS = ['SCHOOL', 'ZONE', 'DISTRICT', 'STATE', 'NATIONAL', 'INTERNATIONAL'];
export const ExtraCurricular = tenantModel('ExtraCurricular', { studentId: oid('Student', { required: true }), classId: oid('ClassRoom'), activity: { type: String, required: true }, category: { type: String, enum: EXTRA_CATEGORIES, default: 'OTHER' }, level: { type: String, enum: EXTRA_LEVELS, default: 'SCHOOL' }, position: String, achievement: String, date: Date, remarks: String, participatingSchool: String });

// One student on one trip: arrival alert, parent's OK, and pickup / drop by the driver.
export const TripStudent = tenantModel('TripStudent', {
  tripId: oid('TransportTrip', { required: true }), routeId: oid('TransportRoute'), studentId: oid('Student', { required: true }),
  studentName: String, stopName: String, direction: String, parentUserIds: [oid('User')],
  status: { type: String, enum: ['WAITING', 'NOTIFIED', 'ACKNOWLEDGED', 'ARRIVED', 'PICKED_UP', 'DROPPED', 'MISSED'], default: 'WAITING' },
  ackStatus: { type: String, enum: ['NONE', 'PENDING', 'ACKNOWLEDGED', 'PICKUP_COMPLETED', 'EXPIRED'], default: 'NONE' },
  notifiedAt: Date, etaAtNotice: Number, reminders: { type: Number, default: 0 }, lastAlertAt: Date,
  ackAt: Date, ackBy: oid('User'), arrivedAt: Date, pickedAt: Date, missedAt: Date, markedBy: oid('User'),
}, [[{ schoolId: 1, tripId: 1, studentId: 1 }, { unique: true }], [{ schoolId: 1, studentId: 1, createdAt: -1 }]]);
// Transport activity history (trip started, reached school, alerts, OK, pickup, drop, trip completed …)
export const TransportEvent = tenantModel('TransportEvent', {
  tripId: oid('TransportTrip'), routeId: oid('TransportRoute'), studentId: oid('Student'), type: { type: String, required: true },
  at: { type: Date, default: Date.now }, userId: oid('User'), status: String, note: String,
}, [[{ schoolId: 1, at: -1 }], [{ schoolId: 1, tripId: 1, at: 1 }]]);
// A student's confirmed home (pickup) location — set by the parent in the app, or by the school.
export const StudentLocation = tenantModel('StudentLocation', {
  studentId: oid('Student', { required: true }), parentId: oid('Parent'), parentUserId: oid('User'),
  address: String, lat: Number, lng: Number, status: { type: String, enum: ['PENDING', 'CONFIRMED'], default: 'PENDING' },
  source: { type: String, enum: ['GPS', 'MANUAL', 'ADMIN'], default: 'MANUAL' }, confirmedAt: Date, updatedBy: oid('User'),
}, [[{ schoolId: 1, studentId: 1 }, { unique: true }]]);
// Every change of a student's transport assignment (route, stops, fee, status)
export const TransportAssignment = tenantModel('TransportAssignment', {
  studentId: oid('Student', { required: true }), at: { type: Date, default: Date.now }, changedBy: oid('User'),
  from: Object, to: Object, note: String,
}, [[{ schoolId: 1, studentId: 1, at: -1 }]]);
