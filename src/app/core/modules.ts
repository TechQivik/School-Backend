import type { Role } from './auth.service';

// One entry = one working screen (list, search, details, create, delete) against /school/<path>.
// moduleKey / readRoles / writeRoles mirror the backend (src/routes/school-modules.routes.js),
// so the app only shows what the server will actually allow.
export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'time' | 'select' | 'checkbox' | 'ref' | 'lines' | 'applicant';
/** 'ref' fields are picked from a list instead of typing a database ID. */
export type RefSource = 'classes' | 'students' | 'academic-years' | 'subjects' | 'teachers';
export interface Field {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  required?: boolean;
  ref?: RefSource;
  /** For 'lines' fields: the columns of each repeating row (e.g. fee components). */
  sub?: Field[];
  /** Extra checks (same as the server) – see checkField(). */
  rules?: Rule[];
  /** Small help text under the field. */
  hint?: string;
}
/** phone · email · roll · code · past · url · time · min0 · pos · day17 · period · after:<key> · notBefore:<key> · lte:<key> */
export type Rule = string;
export type PermAction = 'view' | 'create' | 'edit' | 'delete';
/** Extra buttons on a record (approve leave, record payment …), handled by the details screen. */
export type RecordAction = 'decide-leave' | 'enroll' | 'publish' | 'generate' | 'pay' | 'pdf';
export interface SchoolModule {
  key: string;
  title: string;
  icon: string;
  path: string;
  moduleKey: string;
  readRoles: Role[];
  writeRoles: Role[];
  /** Who may edit (defaults to writeRoles). */
  editRoles?: Role[];
  /** Hide the + button (records are created by a server action instead). */
  noCreate?: boolean;
  /** Fields shown when editing, if different from the add form. */
  editFields?: Field[];
  actions?: RecordAction[];
  titleField: string;
  subtitleFields: string[];
  badgeField?: string;
  fields: Field[];
  /** Instead of an add form, the + button runs a server action (e.g. "Run payroll for a month"). */
  runAction?: { label: string; path: string; bodyKey: string; prompt: string; placeholder: string; pattern?: RegExp; hint?: string };
}

const STAFF: Role[] = ['SCHOOL_ADMIN', 'TEACHER'];
const ADMIN: Role[] = ['SCHOOL_ADMIN'];
const ALL: Role[] = ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'];
const f = (key: string, label: string, type: FieldType = 'text', options?: string[], required = false): Field => ({ key, label, type, options, required });
const req = (key: string, label: string, type: FieldType = 'text', options?: string[]) => f(key, label, type, options, true);
const ref = (key: string, label: string, source: RefSource, required = false): Field => ({ key, label, type: 'ref', ref: source, required });
const lines = (key: string, label: string, sub: Field[]): Field => ({ key, label, type: 'lines', sub });
/** Adds checks (and an optional hint) to a field. */
const R = (fl: Field, rules: Rule[], hint?: string): Field => ({ ...fl, rules, hint });

/** "8.50", "8:5", "08:50", "8:50 PM" -> "08:50" / "20:50" (same as the server). null when not a time. */
export function normalizeTime(v: any): string | null {
  if (v === undefined || v === null || v === '') return '';
  const m = String(v).trim().match(/^(\d{1,2})[.:](\d{1,2})\s*([AaPp][Mm])?$/);
  if (!m) return null;
  let h = +m[1];
  const min = +m[2];
  const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
/** 24h "14:05" -> "2:05 PM" for showing. */
export function fmtTime(v: any): string {
  const t = normalizeTime(v);
  if (!t) return v ? String(v) : '—';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
/** Capital letter at the start of every word (as the server stores names). */
export const capWords = (s: any) => String(s ?? '').replace(/(^|[\s(\-/])([a-z])/g, (_: string, p: string, c: string) => p + c.toUpperCase());
/** "1B", "Grade 5 - A" – same class label as the website. */
export function classLabel(c: any): string {
  if (!c) return '—';
  const name = capWords(c.name), sec = String(c.section || '').trim().toUpperCase();
  if (!sec) return name;
  return name.length <= 3 ? `${name}${sec}` : `${name} - ${sec}`;
}

const PHONE = /^(\+?91[\s-]?)?[6-9]\d{9}$/;
/**
 * Checks one value. Returns a friendly message, or '' when it is fine.
 * The server checks the same rules (and duplicates), so this is just for instant feedback.
 */
export function checkField(f: Field, value: any, all: Record<string, any>, fields: Field[] = []): string {
  const empty = value === undefined || value === null || String(value).trim() === '';
  if (empty) return f.required ? `${f.label.replace(/ \*$/, '')} is required.` : '';
  const v = String(value).trim();
  const label = (k: string) => fields.find((x) => x.key === k)?.label || k;
  for (const r of f.rules || []) {
    const [name, arg] = r.split(':');
    if (name === 'phone' && !PHONE.test(v.replace(/[\s-]/g, ''))) return 'Enter a 10-digit mobile number, e.g. 9876543210.';
    if (name === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Enter a valid email, e.g. name@school.com.';
    if (name === 'roll' && !/^[A-Za-z0-9-]{1,10}$/.test(v)) return 'Use only letters and numbers (max 10), e.g. 12.';
    if (name === 'code' && !/^[A-Za-z0-9/_-]{1,20}$/.test(v)) return 'Use only letters, numbers, - / _ (max 20).';
    if (name === 'past' && new Date(v) > new Date()) return 'This date cannot be in the future.';
    if (name === 'url' && !/^https?:\/\/\S+$/i.test(v)) return 'Link must start with https://';
    if (name === 'time' && normalizeTime(v) === null) return 'Enter a time like 09:30 or 2:15 PM.';
    if (name === 'min0' && !(Number(v) >= 0)) return 'Must be 0 or more.';
    if (name === 'pos' && !(Number(v) > 0)) return 'Must be more than 0.';
    if (name === 'day17' && !(Number.isInteger(Number(v)) && +v >= 1 && +v <= 7)) return 'Day must be 1 (Monday) to 7 (Sunday).';
    if (name === 'period' && !(Number.isInteger(Number(v)) && +v >= 1 && +v <= 15)) return 'Period must be 1 to 15.';
    const other = arg ? all[arg] : undefined;
    const hasOther = other !== undefined && other !== null && String(other).trim() !== '';
    if (name === 'after' && hasOther && f.type === 'time' && !((normalizeTime(v) || '') > (normalizeTime(other) || ''))) return `Must be after ${label(arg).toLowerCase()}.`;
    if (name === 'after' && hasOther && f.type !== 'time' && !(String(v) > String(other))) return `Must be after ${label(arg).toLowerCase()}.`;
    if (name === 'notBefore' && hasOther && String(v) < String(other)) return `Cannot be before ${label(arg).toLowerCase()}.`;
    if (name === 'lte' && hasOther && Number(v) > Number(other)) return `Cannot be more than ${label(arg).toLowerCase()}.`;
  }
  return '';
}

/** Where each pick-list gets its options, and how an option is shown. */
export const REF_SOURCES: Record<RefSource, { path: string; label: (x: any) => string; empty: string }> = {
  classes: { path: '/school/classes', label: (c) => classLabel(c), empty: 'No classes yet. Add one in Classes first.' },
  students: { path: '/school/students', label: (s) => `${capWords(s.name)}${s.admissionNo ? ' (' + s.admissionNo + ')' : ''}`, empty: 'No students yet. Add one in Students first.' },
  'academic-years': { path: '/school/academic-years', label: (y) => `${y.name}${y.isCurrent ? ' (current)' : ''}`, empty: 'No academic years yet. Open Academic years in the menu and add one first (e.g. 2026-27).' },
  subjects: { path: '/school/subjects', label: (x) => `${capWords(x.name)}${x.code ? ' (' + x.code + ')' : ''}`, empty: 'No subjects yet. Add one in Subjects first.' },
  teachers: { path: '/school/teachers', label: (t) => `${capWords(t.name)}${t.staffId ? ' (' + t.staffId + ')' : ''}`, empty: 'No teachers yet. Add one in Teachers first.' },
};
/** Record fields that point to another record, so screens can show a name instead of an ID. */
export const REF_KEYS: Record<string, RefSource> = {
  classId: 'classes', studentId: 'students', academicYearId: 'academic-years', subjectId: 'subjects', teacherId: 'teachers', classTeacherId: 'teachers',
};

export const SCHOOL_MODULES: SchoolModule[] = [
  { key: 'notifications', title: 'Announcements', icon: 'megaphone-outline', path: 'notifications', moduleKey: 'NOTIFICATIONS', readRoles: ALL, writeRoles: ADMIN,
    titleField: 'title', subtitleFields: ['body'], badgeField: 'audience',
    fields: [req('title', 'Title'), f('body', 'Message', 'textarea'), f('audience', 'Audience', 'select', ['ALL', 'PARENTS', 'TEACHERS', 'CLASS']), ref('classId', 'Class (only if audience is CLASS)', 'classes')] },
  { key: 'homework', title: 'Homework', icon: 'book-outline', path: 'homework', moduleKey: 'HOMEWORK', readRoles: ALL, writeRoles: STAFF,
    titleField: 'title', subtitleFields: ['description', 'dueDate'],
    fields: [ref('classId', 'Class', 'classes', true), ref('subjectId', 'Subject', 'subjects'), req('title', 'Title'), f('description', 'Instructions', 'textarea'), f('dueDate', 'Due date', 'date')] },
  { key: 'daily-activities', title: 'Daily activities', icon: 'color-palette-outline', path: 'daily-activities', moduleKey: 'DAILY_ACTIVITIES', readRoles: ALL, writeRoles: STAFF,
    titleField: 'title', subtitleFields: ['notes', 'date'],
    fields: [ref('classId', 'Class', 'classes', true), req('title', 'Title'), f('date', 'Date', 'date'), f('notes', 'Notes', 'textarea')] },
  { key: 'leaves', title: 'Leave', icon: 'calendar-clear-outline', path: 'leaves', moduleKey: 'LEAVE', readRoles: ALL, writeRoles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT'], editRoles: STAFF, actions: ['decide-leave'],
    titleField: 'applicantName', subtitleFields: ['applicantType', 'fromDate', 'toDate', 'reason'], badgeField: 'status',
    // "Leave for": Student (academic year -> class -> student) or Staff (teacher list) – the server fills in the name, class and year
    fields: [{ key: 'applicantId', label: 'Leave for', type: 'applicant', required: true }, req('fromDate', 'From date', 'date'), R(req('toDate', 'To date', 'date'), ['notBefore:fromDate']), req('reason', 'Reason', 'textarea')] },
  { key: 'timetable', title: 'Timetable', icon: 'time-outline', path: 'timetable', moduleKey: 'TIMETABLE', readRoles: ALL, writeRoles: ADMIN,
    titleField: 'subjectId', subtitleFields: ['classId', 'day', 'period', 'startTime', 'endTime'],
    fields: [ref('classId', 'Class', 'classes', true), R(req('day', 'Day (1 = Monday … 7)', 'number'), ['day17']), R(req('period', 'Period', 'number'), ['period'], 'Each class can have only one subject per period.'), R(f('startTime', 'Start time', 'time'), ['time']), R(f('endTime', 'End time', 'time'), ['time', 'after:startTime']), ref('subjectId', 'Subject', 'subjects'), ref('teacherId', 'Teacher', 'teachers')] },
  { key: 'exams', title: 'Examinations', icon: 'school-outline', path: 'exams', moduleKey: 'EXAMS', readRoles: ALL, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['term', 'startDate'], badgeField: 'published',
    fields: [req('name', 'Exam name'), ref('classId', 'Class', 'classes', true), f('term', 'Term'), f('startDate', 'Start', 'date'), R(f('endDate', 'End', 'date'), ['notBefore:startDate']),
      lines('schedule', 'Subjects & marks', [ref('subjectId', 'Subject', 'subjects'), f('date', 'Date', 'date'), R(f('maxMarks', 'Max marks', 'number'), ['pos']), R(f('passMarks', 'Pass marks', 'number'), ['min0', 'lte:maxMarks'])])],
    actions: ['publish'] },
  { key: 'fee-invoices', title: 'Fees', icon: 'wallet-outline', path: 'fee-invoices', moduleKey: 'FEES', readRoles: ALL, writeRoles: ADMIN,
    titleField: 'title', subtitleFields: ['amount', 'dueDate'], badgeField: 'status',
    fields: [ref('studentId', 'Student', 'students', true), req('title', 'Title'), R(req('amount', 'Amount (₹)', 'number'), ['pos']), R(f('discount', 'Discount (₹)', 'number'), ['min0', 'lte:amount']), f('dueDate', 'Due date', 'date')],
    actions: ['pdf', 'pay'] },
  { key: 'events', title: 'Events', icon: 'sparkles-outline', path: 'events', moduleKey: 'EVENTS', readRoles: ALL, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['date', 'description'],
    fields: [req('name', 'Event'), f('date', 'Date', 'date'), f('description', 'Description', 'textarea')] },
  { key: 'meetings', title: 'Meetings', icon: 'videocam-outline', path: 'meetings', moduleKey: 'MEETINGS', readRoles: ALL, writeRoles: ADMIN,
    titleField: 'title', subtitleFields: ['scheduledAt', 'link'],
    fields: [req('title', 'Title'), f('scheduledAt', 'When', 'date'), R(f('link', 'Meeting link'), ['url'])] },
  { key: 'transport', title: 'Transport', icon: 'bus-outline', path: 'transport-routes', moduleKey: 'TRANSPORT', readRoles: ALL, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['vehicleNo', 'driverName', 'driverPhone'],
    fields: [req('name', 'Route'), f('vehicleNo', 'Vehicle no'), f('driverName', 'Driver'), R(f('driverPhone', 'Driver phone'), ['phone']), R(f('monthlyFee', 'Monthly fee (₹)', 'number'), ['min0'])] },
  { key: 'portfolio', title: 'Portfolio', icon: 'ribbon-outline', path: 'portfolio', moduleKey: 'PORTFOLIO', readRoles: ALL, writeRoles: STAFF,
    titleField: 'title', subtitleFields: ['category', 'date'],
    fields: [ref('studentId', 'Student', 'students', true), f('category', 'Category'), req('title', 'Title'), f('description', 'Description', 'textarea'), f('date', 'Date', 'date')] },
  { key: 'students', title: 'Students', icon: 'people-outline', path: 'students', moduleKey: 'STUDENTS', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['admissionNo', 'rollNo'], badgeField: 'status',
    fields: [R(req('admissionNo', 'Admission no'), ['code'], 'Must be different for every student.'), req('name', 'Name'), R(f('dob', 'Date of birth', 'date'), ['past']), f('gender', 'Gender', 'select', ['MALE', 'FEMALE', 'OTHER']), ref('classId', 'Class', 'classes', true), R(f('rollNo', 'Roll no'), ['roll'], 'Must be different for every student in the class.'), f('bloodGroup', 'Blood group'), f('status', 'Status', 'select', ['ACTIVE', 'TC_ISSUED', 'ALUMNI']), f('address', 'Address', 'textarea')] },
  { key: 'teachers', title: 'Teachers', icon: 'person-outline', path: 'teachers', moduleKey: 'TEACHERS', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['staffId', 'phone'],
    fields: [R(req('staffId', 'Staff ID'), ['code'], 'Must be different for every teacher.'), req('name', 'Name'), R(f('phone', 'Phone'), ['phone']), R(f('email', 'Email'), ['email']), f('qualification', 'Qualification'), f('joiningDate', 'Joining date', 'date'), R(f('basicSalary', 'Basic salary', 'number'), ['min0'])] },
  { key: 'parents', title: 'Parents', icon: 'home-outline', path: 'parents', moduleKey: 'PARENTS', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['phone', 'email'],
    fields: [req('name', 'Name'), R(req('phone', 'Phone'), ['phone']), R(f('email', 'Email'), ['email']), f('occupation', 'Occupation')] },
  { key: 'classes', title: 'Classes', icon: 'grid-outline', path: 'classes', moduleKey: 'STUDENTS', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['section', 'board', 'capacity'],
    fields: [req('name', 'Class'), f('section', 'Section'), req('board', 'Board', 'select', ['MATRIC', 'CBSE', 'ICSE', 'ISC', 'STATE', 'IGCSE']), ref('academicYearId', 'Academic year', 'academic-years', true), ref('classTeacherId', 'Class teacher', 'teachers'), R(f('capacity', 'Capacity', 'number'), ['pos'])] },
  { key: 'subjects', title: 'Subjects', icon: 'library-outline', path: 'subjects', moduleKey: 'STUDENTS', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['code', 'maxMarks'],
    fields: [req('name', 'Subject'), f('code', 'Code'), ref('classId', 'Class', 'classes'), ref('teacherId', 'Teacher', 'teachers'), R(f('maxMarks', 'Max marks', 'number'), ['pos'])] },
  { key: 'admissions', title: 'Admissions', icon: 'document-text-outline', path: 'admissions', moduleKey: 'ADMISSIONS', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'applicantName', subtitleFields: ['appliedClass', 'phone'], badgeField: 'status',
    fields: [req('applicantName', 'Applicant'), R(f('dob', 'Date of birth', 'date'), ['past']), f('appliedClass', 'Applied class'), f('guardianName', 'Guardian'), R(f('phone', 'Phone'), ['phone']), f('status', 'Status', 'select', ['APPLIED', 'SHORTLISTED', 'APPROVED', 'REJECTED'])],
    actions: ['enroll'] },
  { key: 'inventory', title: 'Inventory', icon: 'cube-outline', path: 'inventory', moduleKey: 'INVENTORY', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['category', 'quantity'],
    fields: [req('name', 'Item'), f('category', 'Category'), R(f('quantity', 'Quantity', 'number'), ['min0']), R(f('minStock', 'Minimum stock', 'number'), ['min0']), f('unit', 'Unit')] },
  { key: 'academic-years', title: 'Academic years', icon: 'calendar-outline', path: 'academic-years', moduleKey: 'ACADEMIC_YEAR', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: ['startDate', 'endDate'], badgeField: 'isCurrent',
    fields: [req('name', 'Name (e.g. 2026-27)'), req('startDate', 'Start date', 'date'), R(req('endDate', 'End date', 'date'), ['after:startDate']), f('isCurrent', 'This is the current year', 'checkbox')] },
  { key: 'fee-structures', title: 'Fee structures', icon: 'layers-outline', path: 'fee-structures', moduleKey: 'FEES', readRoles: ADMIN, writeRoles: ADMIN,
    titleField: 'name', subtitleFields: [],
    fields: [req('name', 'Name (e.g. Class 5 – 2026-27)'), ref('academicYearId', 'Academic year', 'academic-years', true), ref('classId', 'Class (blank = all classes)', 'classes'),
      lines('components', 'Fee components', [req('title', 'Title'), R(req('amount', 'Amount (₹)', 'number'), ['pos']), f('dueDate', 'Due date', 'date')])],
    actions: ['generate'] },
  { key: 'payroll', title: 'Payroll', icon: 'cash-outline', path: 'payroll', moduleKey: 'PAYROLL', readRoles: ADMIN, writeRoles: ADMIN,
    titleField: 'month', subtitleFields: ['net', 'basic', 'lopDays'], badgeField: 'status', fields: [], noCreate: true,
    editFields: [R(f('allowances', 'Allowances (₹)', 'number'), ['min0']), R(f('deductions', 'Deductions (₹)', 'number'), ['min0']), f('status', 'Status', 'select', ['DRAFT', 'PAID'])],
    runAction: { label: 'Run payroll', path: 'payroll/run', bodyKey: 'month', prompt: 'Run payroll for which month?', placeholder: 'YYYY-MM, e.g. 2026-12', pattern: /^\d{4}-(0[1-9]|1[0-2])$/,
      hint: 'Creates draft salaries for all teachers, minus unpaid (absent) days.' } },
  { key: 'certificates', title: 'Certificates', icon: 'medal-outline', path: 'certificates', moduleKey: 'CERTIFICATES', readRoles: STAFF, writeRoles: ADMIN,
    titleField: 'type', subtitleFields: ['serialNo', 'issuedOn'],
    fields: [ref('studentId', 'Student', 'students', true), req('type', 'Type', 'select', ['BONAFIDE', 'TC', 'CONDUCT', 'ACHIEVEMENT']), f('serialNo', 'Serial no')] },
];

export const findModule = (key: string | null) => SCHOOL_MODULES.find((m) => m.key === key);

/** Singular name for "Add …" / "New …" titles. */
const ONE: Record<string, string> = {
  notifications: 'announcement', homework: 'homework', 'daily-activities': 'daily activity', leaves: 'leave request', timetable: 'timetable period',
  exams: 'exam', 'fee-invoices': 'fee invoice', events: 'event', meetings: 'meeting', transport: 'transport route', portfolio: 'portfolio item',
  students: 'student', teachers: 'teacher', parents: 'parent', classes: 'class', admissions: 'admission', inventory: 'inventory item',
  certificates: 'certificate', 'academic-years': 'academic year', 'fee-structures': 'fee structure', payroll: 'payroll', subjects: 'subject',
};
export const singular = (m?: SchoolModule) => (m ? ONE[m.key] || m.title.toLowerCase() : '');

/**
 * Can this role do `action` in module `m`?
 * Built-in rules come from the backend routes. For teachers, the School Admin can switch actions on/off
 * per module (User roles), and the server sends that as `permissions` in /school/tenant.
 * Parents / students are fixed by the server (own child only) and never configurable.
 */
export function can(role: Role | undefined, perms: Record<string, string[]> | null, m: SchoolModule | undefined, action: PermAction): boolean {
  if (!role || !m) return false;
  const roles = action === 'view' ? m.readRoles : action === 'create' ? m.writeRoles : action === 'edit' ? m.editRoles || m.writeRoles : (['SCHOOL_ADMIN'] as Role[]);
  const builtIn = role === 'SCHOOL_ADMIN' || roles.includes(role);
  // Settings sent by the server in /school/tenant (same rules as the website):
  //  School Admin – full access unless the Super Admin narrowed it for this school
  //  Teacher      – the School Admin's Teacher setting, or this teacher's own access for the current year
  //  Parent       – can only be narrowed by the School Admin (never more than "own child")
  const p = perms && Array.isArray(perms[m.moduleKey]) ? perms[m.moduleKey] : null;
  if (!p) return builtIn;
  if (role === 'TEACHER' || role === 'SCHOOL_ADMIN') return p.includes(action);
  return builtIn && p.includes(action);
}

export function visibleModules(role: Role | undefined, entitled: Set<string>, perms: Record<string, string[]> | null = null): SchoolModule[] {
  if (!role) return [];
  return SCHOOL_MODULES.filter((m) => entitled.has(m.moduleKey) && can(role, perms, m, 'view'));
}

const LABELS: Record<string, string> = {
  dueDate: 'Due', fromDate: 'From', toDate: 'To', startDate: 'Starts', endDate: 'Ends', date: 'Date', scheduledAt: 'When',
  issuedOn: 'Issued', admissionNo: 'Adm. no', rollNo: 'Roll', staffId: 'Staff ID', vehicleNo: 'Vehicle', driverName: 'Driver',
  driverPhone: 'Phone', applicantType: 'For', appliedClass: 'Class', serialNo: 'Serial', amount: '₹', day: 'Day', period: 'Period',
  endTime: 'Until', capacity: 'Capacity', applicantName: 'Name', code: 'Code', maxMarks: 'Max marks', classTeacherId: 'Class teacher', subjectId: 'Subject', classId: 'Class', studentId: 'Student', academicYearId: 'Academic year',
  allowances: 'Allowances ₹', deductions: 'Deductions ₹', receiptNo: 'Receipt', quantity: 'Qty', net: 'Net ₹', basic: 'Basic ₹', lopDays: 'LOP days', teacherId: 'Teacher', section: 'Section', board: 'Board', category: 'Category',
};
const isIsoDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);

export function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (isIsoDate(v)) return new Date(v as string).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  if (Array.isArray(v)) return v.length ? `${v.length} item(s)` : '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** One value, ready to show: names instead of ids, 12-hour times, weekday names, Student / Staff … */
export function showField(key: string, v: any, names: Record<string, string> = {}): string {
  if (v === null || v === undefined || v === '') return '—';
  if (REF_KEYS[key]) return names[String(v)] || (key === 'classId' || key === 'studentId' ? '…' : formatValue(v));
  if (key === 'startTime' || key === 'endTime') return fmtTime(v);
  if (key === 'day' && Number(v) >= 1 && Number(v) <= 7) return DAYS[Number(v)];
  if (key === 'applicantType') return v === 'STAFF' ? 'Staff' : v === 'STUDENT' ? 'Student' : String(v);
  if (key === 'applicantName' || key === 'name') return capWords(v);
  return formatValue(v);
}

/** Main line of a record in lists / details (with sensible fallbacks). */
export function recordTitle(m: SchoolModule, item: any, names: Record<string, string> = {}): string {
  const v = item?.[m.titleField];
  if (v !== undefined && v !== null && v !== '') return showField(m.titleField, v, names);
  if (m.key === 'leaves') return item?.reason ? capWords(item.reason) : 'Leave request';
  if (m.key === 'timetable') return item?.period ? `Period ${item.period}` : 'Period';
  return '—';
}

export function subtitle(m: SchoolModule, item: any, names: Record<string, string> = {}): string {
  return m.subtitleFields
    .filter((k) => item[k] !== undefined && item[k] !== null && item[k] !== '' && k !== m.titleField)
    .map((k) => (k === 'body' || k === 'description' || k === 'notes' || k === 'reason' || k === 'applicantType' || k === 'day' || k === 'classId'
      ? showField(k, item[k], names) : `${LABELS[k] || k}: ${showField(k, item[k], names)}`))
    .join(' · ');
}

/** The pick-lists a module's list / details need names from. */
export function refSourcesOf(m: SchoolModule): RefSource[] {
  const keys = [m.titleField, ...m.subtitleFields, ...m.fields.map((f) => f.key), ...m.fields.flatMap((f) => (f.sub || []).map((c) => c.key))];
  return [...new Set(keys.filter((k) => REF_KEYS[k]).map((k) => REF_KEYS[k]))];
}

export function labelFor(m: SchoolModule, key: string): string {
  return m.fields.find((x) => x.key === key)?.label || LABELS[key] || key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}
