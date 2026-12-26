// Demo school generator (Super Admin → "Create demo school", or: npm run seed:demo).
// Builds one complete sample school (Thudiyalur, Coimbatore – 11.093794, 76.941659): LKG–Class 12 × 3 sections × 25 students, every subject class-wise, teachers and office staff,
// a clash-free timetable, attendance, fees with payments, exams with marks, homework, transport, payroll and a sample for every module.
// Everything is made-up sample data. All logins use one password chosen by the Super Admin; e-mails end with @<code>.example (never delivered).
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import School from '../models/School.js';
import Branch from '../models/Branch.js';
import User from '../models/User.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import Subscription from '../models/Subscription.js';
import { AcademicYear, ClassRoom, Subject, Student, Teacher, Parent, Admission, StudentGroup, GROUP_DEFAULTS } from '../models/academic.models.js';
import * as O from '../models/ops.models.js';
import { computePay } from '../utils/payroll.js';
import { MODULES } from '../config/modules.js';

const ID = () => new mongoose.Types.ObjectId();
const DAY = 864e5;

// ---------------------------------------------------------------- sample names (Tamil Nadu / India)
const BOYS = 'Aarav Aditya Ajay Akash Arjun Arun Ashwin Bala Bharath Dhanush Dinesh Gautham Gokul Hari Harish Jai Karthik Kavin Kishore Lokesh Madhan Manoj Mohan Mukesh Naveen Nithin Pranav Pradeep Rahul Rajesh Ram Ravi Rohit Sachin Sanjay Santhosh Saravanan Sathish Sharvesh Siddharth Surya Tharun Varun Vasanth Vignesh Vijay Vikram Vishal Yash Yuvan Abdul Imran Joseph John Daniel Samuel Irfan Faizal Kabir Nikhil Aakash Deepak Gowtham Jeeva Kathir Mithran Nandha Prasanth Ragul Sabari'.split(' ');
const GIRLS = 'Aadhya Abinaya Aishwarya Ananya Anjali Aparna Bhavya Charulatha Deepika Dharani Divya Gayathri Harini Indhu Janani Jothika Kavya Keerthana Lakshmi Madhumitha Meena Monika Nandhini Nisha Oviya Pavithra Pooja Preethi Priya Rakshitha Revathi Roshini Sahana Sandhya Shalini Shruthi Sneha Sowmya Swathi Tharani Vaishnavi Varsha Yazhini Yamini Fathima Ayesha Mary Jennifer Sharon Diya Akshaya Brindha Dhivya Hema Iniya Kaviya Mahalakshmi Nivetha Pradeepa Ramya Sangavi'.split(' ');
const FATHERS = 'Senthil Murugan Kannan Ramesh Suresh Rajendran Venkatesh Krishnan Balaji Prakash Anand Selvam Kumar Mani Shankar Ganesh Raja Sekar Elango Arumugam Palani Sivakumar Natarajan Saravanan Rajkumar Mohammed Antony Joseph Thomas Karthikeyan Muthu Velu Gopal Ilango Jagan'.split(' ');
const MOTHERS = 'Lakshmi Meena Saranya Kavitha Revathi Malathi Uma Jayanthi Sumathi Vijaya Geetha Radha Priya Anitha Deepa Sangeetha Banu Fathima Mary Selvi Chitra Kalpana Nirmala Padma Shanthi Vasuki'.split(' ');
const INITIALS = 'A B C D E G J K M N P R S T V'.split(' ');
const JOBS = ['Software engineer', 'Business', 'Teacher', 'Doctor', 'Government employee', 'Bank officer', 'Driver', 'Shop owner', 'Farmer', 'Electrician', 'Accountant', 'Nurse', 'Mechanic', 'Police', 'Homemaker', 'Contractor', 'Lawyer', 'Engineer'];
const T_FEMALE = 'Kavitha Sangeetha Revathi Malathi Jayanthi Sumathi Geetha Anitha Deepa Priya Lavanya Gomathi Hemalatha Indira Jothi Kalaivani Latha Mythili Nalini Padmini Radhika Santhi Uma Vanitha Vidya Bhuvana Chandra Dhanalakshmi Ezhil Girija Jansi Kamala Mangai Nithya Poornima Rani Selvi Sudha Thenmozhi Usha'.split(' ');
const T_MALE = 'Suresh Ramesh Prakash Rajesh Senthil Murali Karthik Ganesh Balaji Anand Kumaravel Sathish Venkat Manikandan Arul Dinesh Elango Gopinath Ilangovan Jayakumar Kannan Lingesh Mohan Natarajan Palanisamy Raghu Shankar Thiyagu Vinoth Yuvaraj'.split(' ');
const T_SECOND = 'Ramesh Kumar Rajan Selvaraj Murugan Krishnan Babu Sundaram Raman Natarajan Pandian Venkatesan Shanmugam Subramanian Ravi Jagan Chandran Mohan Sekar Prabhu'.split(' ');
const STREETS = ['Gandhi Road', 'Nehru Street', 'Anna Salai', 'Kamarajar Street', 'Bharathi Nagar 2nd Street', 'Main Road', 'Church Street', 'Temple Street', 'Lake View Road', 'VOC Street', 'Periyar Nagar', 'Rajaji Street', 'MGR Road', 'Thiruvalluvar Street'];
const AREAS = [['Thudiyalur', '641034'], ['Vellakinar', '641029'], ['Kavundampalayam', '641030'], ['GN Mills', '641029'], ['Saibaba Colony', '641011'], ['Narasimhanaickenpalayam', '641031'], ['Periyanaickenpalayam', '641020'], ['Saravanampatti', '641035'], ['Chinnavedampatti', '641049'], ['Ganapathy', '641006'], ['Maniyakaranpalayam', '641006'], ['Edayarpalayam', '641025'], ['Vadavalli', '641041'], ['Kanuvai', '641108'], ['Somayampalayam', '641108'], ['Urumandampalayam', '641029'], ['Nallampalayam', '641006'], ['Kurudampalayam', '641017']];
// School location (Thudiyalur, Coimbatore) and the 6 bus routes around it: [first stop … last stop before school] with the direction (degrees from north) and distances (km) of each stop
const SCHOOL_AT = { lat: 11.093794, lng: 76.941659 };
const ROUTES = [
  ['Periyanaickenpalayam', 'Kurudampalayam', 'Narasimhanaickenpalayam', 'Vellakinar Pirivu', 5, [7.4, 5.4, 3.6, 1.6]],
  ['Saibaba Colony', 'GN Mills', 'Kavundampalayam', 'Thudiyalur', 182, [7.6, 5.6, 3.6, 1.5]],
  ['Saravanampatti', 'Chinnavedampatti', 'Urumandampalayam', 'Vellakinar', 100, [7.2, 5.3, 3.4, 1.7]],
  ['Ganapathy', 'Maniyakaranpalayam', 'Nallampalayam', 'Thudiyalur East', 145, [7.5, 5.5, 3.5, 1.8]],
  ['Vadavalli', 'Edayarpalayam', 'Somayampalayam', 'Thadagam Road', 222, [8.0, 5.8, 3.7, 1.7]],
  ['Kanuvai', 'Chinna Thadagam Road', 'Pannimadai Road', 'Kalikkanaickenpalayam', 280, [7.0, 5.2, 3.5, 1.6]],
];
/** Point at a bearing (degrees) and distance (km) from a start point. */
function offset(from, bearing, km) {
  const R = 6371, d = km / R, b = bearing * Math.PI / 180, la = from.lat * Math.PI / 180, lo = from.lng * Math.PI / 180;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return { lat: +(la2 * 180 / Math.PI).toFixed(6), lng: +(lo2 * 180 / Math.PI).toFixed(6) };
}
const BLOOD = ['O+', 'O+', 'O+', 'B+', 'B+', 'A+', 'A+', 'AB+', 'O-', 'B-', 'A-'];
const RELIGION = [['Hindu', 80], ['Christian', 10], ['Muslim', 9], ['Jain', 1]];
const CATEGORY = [['OBC', 55], ['GENERAL', 20], ['SC', 18], ['ST', 2], ['EWS', 5]];
const TONGUE = [['Tamil', 82], ['Telugu', 7], ['Malayalam', 4], ['Urdu', 4], ['Hindi', 3]];

// ---------------------------------------------------------------- classes, subjects and weekly periods
const LEVELS = ['LKG', 'UKG', ...Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`)];
const GROUP_BY_SECTION = { A: 'Bio-Maths', B: 'Computer Science', C: 'Accounts' };
const NON_EXAM = new Set(['Rhymes & Stories', 'Art & Craft', 'Play & PT', 'Art', 'Physical Education', 'Library', 'Value Education', 'General Knowledge']);
// [subject, code, periods per week, teacher pool]
function subjectsFor(level, section) {
  const n = level === 'LKG' || level === 'UKG' ? 0 : Number(level.split(' ')[1]);
  if (n === 0) return [['English', 'ENG', 6, 'PRE'], ['Tamil', 'TAM', 5, 'PRE'], ['Numbers', 'NUM', 6, 'PRE'], ['EVS', 'EVS', 4, 'PRE'], ['Rhymes & Stories', 'RHY', 4, 'PRE'], ['Art & Craft', 'ART', 3, 'ART'], ['Play & PT', 'PT', 2, 'PE']];
  if (n <= 2) return [['English', 'ENG', 7, 'ENG_P'], ['Tamil', 'TAM', 6, 'TAM'], ['Hindi', 'HIN', 4, 'HIN'], ['Mathematics', 'MAT', 8, 'MAT_P'], ['EVS', 'EVS', 5, 'SCI_P'], ['Computer Science', 'CSC', 2, 'COMP'], ['General Knowledge', 'GK', 2, 'SCI_P'], ['Art', 'ART', 2, 'ART'], ['Physical Education', 'PT', 2, 'PE'], ['Library', 'LIB', 1, 'LIB'], ['Value Education', 'VAL', 1, 'ART']];
  if (n <= 5) return [['English', 'ENG', 7, 'ENG_P'], ['Tamil', 'TAM', 6, 'TAM'], ['Hindi', 'HIN', 4, 'HIN'], ['Mathematics', 'MAT', 8, 'MAT_P'], ['Science', 'SCI', 5, 'SCI_P'], ['Social Science', 'SOC', 4, 'SOC'], ['Computer Science', 'CSC', 2, 'COMP'], ['General Knowledge', 'GK', 1, 'SCI_P'], ['Art', 'ART', 1, 'ART'], ['Physical Education', 'PT', 2, 'PE']];
  if (n <= 8) return [['English', 'ENG', 6, 'ENG_H'], ['Tamil', 'TAM', 5, 'TAM'], ['Hindi', 'HIN', 4, 'HIN'], ['Mathematics', 'MAT', 7, 'MAT_H'], ['Science', 'SCI', 7, 'SCI_H'], ['Social Science', 'SOC', 6, 'SOC'], ['Computer Science', 'CSC', 2, 'COMP'], ['Physical Education', 'PT', 2, 'PE'], ['Value Education', 'VAL', 1, 'ART']];
  if (n <= 10) return [['English', 'ENG', 6, 'ENG_H'], ['Tamil', 'TAM', 5, 'TAM'], ['Hindi', 'HIN', 3, 'HIN'], ['Mathematics', 'MAT', 8, 'MAT_H'], ['Science', 'SCI', 8, 'SCI_H'], ['Social Science', 'SOC', 6, 'SOC'], ['Information Technology', 'IT', 2, 'COMP'], ['Physical Education', 'PT', 2, 'PE']];
  const lang = [['English', 'ENG', 5, 'ENG_H'], ['Tamil', 'TAM', 4, 'TAM']], tail = [['Physical Education', 'PT', 2, 'PE'], ['Library', 'LIB', 1, 'LIB']];
  if (section === 'C') return [...lang, ['Accountancy', 'ACC', 8, 'COM'], ['Business Studies', 'BST', 7, 'COM'], ['Economics', 'ECO', 7, 'ECO'], ['Applied Mathematics', 'AMT', 6, 'MAT_S'], ...tail];
  return [...lang, ['Physics', 'PHY', 7, 'PHY'], ['Chemistry', 'CHE', 7, 'CHE'], ['Mathematics', 'MAT', 7, 'MAT_S'], section === 'B' ? ['Computer Science', 'CSC', 7, 'COMP'] : ['Biology', 'BIO', 7, 'BIO'], ...tail];
}
const POOL = {
  PRE: ['Pre-primary teacher', 'B.A., D.T.Ed. (Montessori)'], ENG_P: ['English teacher', 'B.A. English, B.Ed.'], ENG_H: ['English teacher', 'M.A. English, B.Ed.'], TAM: ['Tamil teacher', 'M.A. Tamil, B.Ed.'],
  HIN: ['Hindi teacher', 'M.A. Hindi, B.Ed.'], MAT_P: ['Mathematics teacher', 'B.Sc. Mathematics, B.Ed.'], MAT_H: ['Mathematics teacher', 'M.Sc. Mathematics, B.Ed.'], MAT_S: ['PG Mathematics teacher', 'M.Sc. Mathematics, M.Ed.'],
  SCI_P: ['Science teacher', 'B.Sc., B.Ed.'], SCI_H: ['Science teacher', 'M.Sc. Physics, B.Ed.'], SOC: ['Social Science teacher', 'M.A. History, B.Ed.'], COMP: ['Computer teacher', 'M.C.A., B.Ed.'],
  PHY: ['PG Physics teacher', 'M.Sc. Physics, B.Ed.'], CHE: ['PG Chemistry teacher', 'M.Sc. Chemistry, B.Ed.'], BIO: ['PG Biology teacher', 'M.Sc. Zoology, B.Ed.'], COM: ['PG Commerce teacher', 'M.Com., B.Ed.'],
  ECO: ['PG Economics teacher', 'M.A. Economics, B.Ed.'], ART: ['Art & craft teacher', 'B.F.A.'], PE: ['Physical Education teacher', 'B.P.Ed.'], LIB: ['Librarian', 'M.Lib.I.Sc.'],
};
const MAX_LOAD = 34;   // periods per week per teacher (out of 40)
const TIMES = [['08:45', '09:30'], ['09:30', '10:15'], ['10:30', '11:15'], ['11:15', '12:00'], ['12:40', '13:20'], ['13:20', '14:00'], ['14:10', '14:50'], ['14:50', '15:30']];

// ---------------------------------------------------------------- small helpers
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const ymd = (d) => d.toISOString().slice(0, 10);
const utc = (y, m, d) => new Date(Date.UTC(y, m, d));
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Create the whole demo school. Returns a summary with the logins. */
export async function createDemoSchool({ code = 'DEMO', name = 'Techqivik Demo School', password, location = SCHOOL_AT, createdBy, perSection = 25, sections = ['A', 'B', 'C'], now = new Date(), seed = 2026, onProgress = () => {} } = {}) {
  code = String(code || 'DEMO').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'DEMO';
  if (!password || String(password).length < 10) throw Object.assign(new Error('Password must have at least 10 characters.'), { status: 400 });
  perSection = Math.max(1, Math.min(60, Number(perSection) || 25));
  const domain = `${code.toLowerCase()}.example`;
  if (await School.exists({ code })) throw Object.assign(new Error(`A school with code ${code} already exists. Choose another code or delete that demo school first.`), { status: 409 });
  if (await User.exists({ email: new RegExp(`@${domain.replace('.', '\\.')}$`) })) throw Object.assign(new Error(`Logins ending with @${domain} already exist. Choose another code.`), { status: 409 });

  const R = rng(seed), rand = (n) => Math.floor(R() * n), pick = (a) => a[rand(a.length)], chance = (p) => R() < p;
  const weighted = (list) => { let x = R() * list.reduce((s, [, w]) => s + w, 0); for (const [v, w] of list) { if ((x -= w) < 0) return v; } return list[0][0]; };
  const phone = () => `9${rand(9) + 1}${String(rand(1e8)).padStart(8, '0')}`;
  const hash = await bcrypt.hash(String(password), 12);
  const today = utc(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sy = now.getUTCMonth() >= 5 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;   // academic year starts in June
  const ayName = `${sy}-${String(sy + 1).slice(2)}`;

  const schoolId = ID(), branchId = ID(), adminId = ID();
  const base = { schoolId, branchId, createdBy: adminId };
  const counts = {};
  const put = async (label, Model, docs) => {
    if (!docs.length) return;
    for (const c of chunk(docs, 1000)) await Model.insertMany(c, { ordered: true });
    counts[label] = (counts[label] || 0) + docs.length;
  };
  const users = [];   // inserted at the end (pre-hashed password)
  const login = (doc) => { const u = { _id: ID(), password: hash, isActive: true, schoolId, branchId, ...doc }; users.push(u); return u; };

  try {
    // ---------- 1. school, branch, plan, subscription, admin logins
    onProgress('Creating the school');
    let plan = await SubscriptionPlan.findOne({ code: 'DEMO-ALL' });
    if (!plan) plan = await SubscriptionPlan.create({ name: 'Demo – all modules', code: 'DEMO-ALL', description: 'Used only by demo schools (hidden from sale).', price: 0, billingCycle: 'YEARLY', maxStudents: 5000, maxBranches: 3, modules: MODULES, isActive: false });
    await School.create({ _id: schoolId, name, code, isDemo: true, email: `office@${domain}`, phone: '04222692345', address: 'No. 45, Mettupalayam Road, Thudiyalur', city: 'Coimbatore', state: 'Tamil Nadu', country: 'India',
      location: { lat: +location.lat, lng: +location.lng }, udiseCode: '33029900101', status: 'ACTIVE', theme: 'BLUE', createdBy: createdBy || adminId,
      onlineAdmission: { enabled: true, note: `Admissions open for ${sy + 1}-${String(sy + 2).slice(2)}`, classes: LEVELS.slice(0, 12) },
      websiteAccess: { enabled: true, type: 'DYNAMIC', maxPages: 15, premiumTemplates: true, premiumComponents: true, mediaLimitMb: 200, priceNote: 'Demo school', enabledAt: now },
      privacy: { contactName: 'Office Manager', contactEmail: `office@${domain}`, contactPhone: '04222692345', retentionYears: 3 },
      whatsapp: { enabled: false } });
    await Branch.create({ _id: branchId, schoolId, name: `${name} - Main Branch`, code: `${code}-MAIN`, address: 'No. 45, Mettupalayam Road, Thudiyalur', city: 'Coimbatore', isMain: true, phone: '04222692345', incharge: 'Principal' });
    await Subscription.create({ schoolId, planId: plan._id, status: 'ACTIVE', startDate: utc(sy, 5, 1), endDate: utc(sy + 1, 5, 30), amount: 0, modules: MODULES, maxStudents: 5000, maxBranches: 3, createdBy: createdBy || adminId });
    login({ _id: adminId, name: 'Demo School Admin', email: `admin@${domain}`, role: 'SCHOOL_ADMIN' });
    login({ name: 'Dr. Meenakshi Sundaram', email: `principal@${domain}`, role: 'PRINCIPAL' });
    login({ name: 'R. Chandrasekaran', email: `correspondent@${domain}`, role: 'CORRESPONDENT' });
    await StudentGroup.insertMany(GROUP_DEFAULTS.map((g) => ({ schoolId, name: g, createdBy: adminId })));

    // ---------- 2. academic year, classes, subjects
    onProgress('Creating classes and subjects');
    const ayId = ID();
    await put('academicYears', AcademicYear, [{ ...base, _id: ayId, name: ayName, startDate: utc(sy, 5, 1), endDate: utc(sy + 1, 3, 30), isCurrent: true }]);
    const classes = [], subjects = [];
    LEVELS.forEach((level, li) => sections.forEach((sec) => {
      const n = li - 1;   // LKG = -1, UKG = 0, Class 1 = 1 ...
      const c = { ...base, _id: ID(), name: level, section: sec, board: 'CBSE', academicYearId: ayId, capacity: 40, li, n, ...(n >= 11 ? { group: GROUP_BY_SECTION[sec] || 'Bio-Maths' } : {}) };
      c.subs = subjectsFor(level, sec).map(([sname, scode, periods, pool]) => {
        const s = { ...base, _id: ID(), name: sname, code: `${scode}${n <= 0 ? level : n}${sec}`, classId: c._id, maxMarks: n <= 0 ? 50 : 100, periods, pool, exam: !NON_EXAM.has(sname) };
        subjects.push(s); return s;
      });
      classes.push(c);
    }));

    // ---------- 3. teachers (made as needed so nobody teaches more than 34 periods a week) and office staff
    onProgress('Creating teachers and staff');
    const teachers = [];
    let staffNo = 0, femaleI = 0, maleI = 0;
    const newTeacher = (pool, female = pool === 'PRE' || chance(0.7)) => {
      const first = female ? T_FEMALE[femaleI++ % T_FEMALE.length] : T_MALE[maleI++ % T_MALE.length];
      const [designation, qualification] = POOL[pool] || ['Teacher', 'B.Ed.'];
      const exp = 2 + rand(22), senior = /^PG /.test(designation);
      const basicSalary = (senior ? 32000 : pool === 'PRE' ? 16000 : 22000) + exp * 700 + rand(10) * 100;
      const t = { ...base, _id: ID(), name: `${first} ${pick(T_SECOND)}`, staffId: `${code}T${String(++staffNo).padStart(3, '0')}`, staffCategory: 'TEACHER', pool, designation, load: 0, busy: new Set(), classes: new Set(),
        phone: phone(), email: `t${String(staffNo).padStart(3, '0')}@${domain}`, qualification, joiningDate: utc(sy - Math.min(exp, 15), 5, 1 + rand(20)), experienceYears: exp,
        maritalStatus: chance(0.75) ? 'MARRIED' : 'UNMARRIED', employmentStatus: 'WORKING', guardianName: `${pick(FATHERS)} ${pick(INITIALS)}`, guardianPhone: phone(),
        basicSalary, hra: Math.round(basicSalary * 0.2), da: Math.round(basicSalary * 0.1), salaryAllowances: 1000, salaryDeductions: 0, pfApplicable: true, esiApplicable: basicSalary * 1.3 + 1000 <= 21000,
        professionalTax: 208, tdsMonthly: basicSalary > 40000 ? 1500 : 0, bankName: pick(['State Bank of India', 'Indian Bank', 'Canara Bank', 'HDFC Bank', 'ICICI Bank', 'Indian Overseas Bank']),
        bankAccountNo: String(3e10 + rand(9e9)), ifsc: `${pick(['SBIN', 'IDIB', 'CNRB', 'HDFC', 'ICIC', 'IOBA'])}000${1000 + rand(8999)}`, pan: `${'ABCDEFGHJK'[rand(10)]}${'PQRSTUVWXY'[rand(10)]}${'LMNOP'[rand(5)]}P${'ABCDEFGH'[rand(8)]}${1000 + rand(8999)}${'ABCDEFGHJK'[rand(10)]}`,
        uan: String(100000000000 + rand(899999999)) };
      teachers.push(t); return t;
    };
    // a pre-primary teacher for each LKG / UKG section; subject teachers from the pools
    for (const c of classes) for (const s of c.subs) {
      let t;
      if (s.pool === 'PRE') t = teachers.find((x) => x.pool === 'PRE' && x.classes.has(String(c._id))) || teachers.find((x) => x.pool === 'PRE' && !x.classes.size && x.load === 0) || newTeacher('PRE', true);
      else t = teachers.filter((x) => x.pool === s.pool && x.load + s.periods <= MAX_LOAD).sort((a, b) => a.load - b.load)[0] || newTeacher(s.pool);
      t.load += s.periods; t.classes.add(String(c._id)); s.teacherId = t._id;
    }
    // class teachers: each class gets one of its own subject teachers (one class per teacher)
    const ctTaken = new Set();
    for (const c of classes) {
      const own = c.subs.map((s) => teachers.find((t) => String(t._id) === String(s.teacherId))).filter((t) => t && !ctTaken.has(String(t._id)) && !['PE', 'ART', 'LIB'].includes(t.pool));
      const best = own.sort((a, b) => c.subs.filter((s) => String(s.teacherId) === String(b._id)).reduce((x, s) => x + s.periods, 0) - c.subs.filter((s) => String(s.teacherId) === String(a._id)).reduce((x, s) => x + s.periods, 0))[0];
      if (best) { c.classTeacherId = best._id; ctTaken.add(String(best._id)); best.classTeacherOf = `${c.name} ${c.section}`; }
    }
    const OFFICE = [['Office Manager', 28000, 'M.B.A.'], ['Accountant', 24000, 'B.Com., M.Com.'], ['Front Office Executive', 16000, 'B.A.'], ['Admission Counsellor', 18000, 'B.B.A.'], ['Lab Assistant', 14000, 'B.Sc.'], ['IT Administrator', 22000, 'B.E. Computer Science'], ['Transport Coordinator', 18000, 'B.A.'], ['School Nurse', 17000, 'B.Sc. Nursing'], ['Office Assistant', 12000, '12th Std'], ['Security Supervisor', 13000, '10th Std']];
    for (const [role, basicSalary, qualification] of OFFICE) {
      const t = newTeacher('OFFICE', chance(0.5));
      Object.assign(t, { staffCategory: 'OFFICE_STAFF', designation: role, qualification, basicSalary, hra: Math.round(basicSalary * 0.15), da: Math.round(basicSalary * 0.1), esiApplicable: basicSalary * 1.25 + 1000 <= 21000, tdsMonthly: 0 });
    }
    // teacher logins (class access = the classes they teach)
    for (const t of teachers) if (t.staffCategory === 'TEACHER') { const u = login({ name: t.name, email: t.email, role: 'TEACHER', classIds: [...t.classes].map((id) => new mongoose.Types.ObjectId(id)) }); t.userId = u._id; }
    // website faculty
    teachers.filter((t) => t.staffCategory === 'TEACHER').slice(0, 8).forEach((t, i) => Object.assign(t, { showOnWebsite: true, websiteRole: t.designation, websiteOrder: i + 1 }));

    // ---------- 4. clash-free timetable (Mon–Fri, 8 periods; LKG / UKG 6 periods)
    onProgress('Making the timetable');
    const tById = new Map(teachers.map((t) => [String(t._id), t]));
    const periods = [];
    let unplaced = 0;
    const grid = new Map();   // classId -> Map('d-p' -> subject)
    for (const c of classes) {
      const perDay = c.n <= 0 ? 6 : 8, slots = [];
      for (let d = 1; d <= 5; d++) for (let p = 1; p <= perDay; p++) slots.push(`${d}-${p}`);
      const g = new Map(); grid.set(String(c._id), g);
      const count = (sub, d) => [...g.entries()].filter(([k, x]) => x === sub && k.startsWith(`${d}-`)).length;
      const need = c.subs.flatMap((x) => Array(x.periods).fill(x)).sort((a, b) => tById.get(String(b.teacherId)).load - tById.get(String(a.teacherId)).load || b.periods - a.periods);
      for (const sub of need) {
        const t = tById.get(String(sub.teacherId));
        const free = slots.filter((k) => !g.has(k) && !t.busy.has(k)).sort((x, y) => (count(sub, x[0]) - count(sub, y[0])) || (R() - 0.5));
        if (free[0]) { g.set(free[0], sub); t.busy.add(free[0]); continue; }
        // swap: move another period of this class from a slot where this teacher is free to an empty slot of the class
        let done = false;
        for (const empty of slots.filter((k) => !g.has(k))) {
          for (const [k, other] of g) {
            const ot = tById.get(String(other.teacherId));
            if (t.busy.has(k) || ot.busy.has(empty)) continue;
            g.set(empty, other); ot.busy.delete(k); ot.busy.add(empty);
            g.set(k, sub); t.busy.add(k); done = true; break;
          }
          if (done) break;
        }
        if (!done) unplaced++;
      }
    }
    for (const c of classes) for (const [k, sub] of grid.get(String(c._id))) {
      const [d, p] = k.split('-').map(Number);
      periods.push({ ...base, classId: c._id, day: d, period: p, startTime: TIMES[p - 1][0], endTime: TIMES[p - 1][1], subjectId: sub._id, teacherId: sub.teacherId });
    }

    await put('staff', Teacher, teachers.map(({ pool, designation, load, busy, classes: cl, classTeacherOf, ...t }) => t));
    await put('classRecords', ClassRoom, classes.map(({ li, n, subs, ...c }) => c));
    await put('subjectRecords', Subject, subjects.map(({ periods: _p, pool, exam, ...s }) => s));
    await put('timetable', O.Period, periods);

    // ---------- 5. students, parents, logins
    onProgress('Creating students and parents');
    const students = [], parents = [];
    let adm = 0;
    for (const c of classes) {
      const list = [];
      for (let i = 0; i < perSection; i++) {
        const female = chance(0.48), first = female ? pick(GIRLS) : pick(BOYS), fatherFirst = pick(FATHERS), fInit = pick(INITIALS);
        const fatherName = `${fatherFirst} ${fInit}`, motherName = `${pick(MOTHERS)} ${fatherFirst[0]}`;
        const birthYear = sy - (c.n + 5) - (chance(0.3) ? 1 : 0);
        const [area, pin] = pick(AREAS);
        list.push({ female, name: `${first} ${fatherFirst[0]}`, fatherName, motherName, birthYear, area, pin });
      }
      list.sort((a, b) => a.name.localeCompare(b.name));
      list.forEach((x, i) => {
        adm++;
        const sid = ID(), pid = ID(), no = String(adm).padStart(4, '0');
        const usesBus = chance(0.35);
        const parentPhone = phone();
        const pUser = login({ name: x.fatherName, email: `p${no}@${domain}`, role: 'PARENT' });
        const sUser = c.n >= 6 ? login({ name: x.name, email: `s${no}@${domain}`, role: 'STUDENT', classIds: [c._id] }) : null;
        parents.push({ ...base, _id: pid, name: x.fatherName, phone: parentPhone, email: `p${no}@${domain}`, occupation: pick(JOBS), guardianName: x.motherName, studentIds: [sid], userId: pUser._id });
        const joinYear = Math.max(sy - (c.n + 1), sy - 13, sy - rand(c.n + 2));
        students.push({ ...base, _id: sid, admissionNo: `${code}/${joinYear}/${no}`, name: x.name, parentName: x.fatherName, fatherName: x.fatherName, motherName: x.motherName, parentOccupation: parents.at(-1).occupation, parentPhone,
          dob: utc(x.birthYear, rand(12), 1 + rand(28)), gender: x.female ? 'FEMALE' : 'MALE', classId: c._id, rollNo: String(i + 1), parentIds: [pid], status: 'ACTIVE',
          address: `${1 + rand(180)}, ${pick(STREETS)}, ${x.area}, Coimbatore - ${x.pin}`, bloodGroup: pick(BLOOD), userId: sUser?._id,
          apaarId: String(100000000000 + rand(899999999)), penNo: String(20000000000 + rand(899999999)), aadhaarLast4: String(1000 + rand(8999)),
          socialCategory: weighted(CATEGORY), religion: weighted(RELIGION), motherTongue: weighted(TONGUE), nationality: 'Indian', cwsn: chance(0.01), bpl: chance(0.06), minority: false,
          admissionDate: utc(joinYear, 5, 1 + rand(10)), previousSchool: joinYear < sy - c.n ? '' : chance(0.3) ? pick(['St. Mary\'s Matric School', 'Govt. Primary School', 'Little Flower School', 'Vidya Mandir']) : '',
          transportRequired: usesBus, _bus: usesBus ? rand(6) : -1, _ability: 45 + R() * 50, _att: 0.86 + R() * 0.13, _class: c });
      });
    }
    // transport routes + drivers
    onProgress('Creating transport routes');
    const routes = ROUTES.map(([a, b, c, d, bearing, kms], i) => {
      const stops = [a, b, c, d];
      const drv = login({ name: `${pick(T_MALE)} ${pick(T_SECOND)}`, email: `driver${i + 1}@${domain}`, role: 'DRIVER' });
      return { ...base, _id: ID(), name: `Route ${i + 1} – ${stops[0]}`, routeNumber: `R${i + 1}`, vehicleNo: `TN 38 ${'ABCDEF'[i]}${'XYZ'[i % 3]} ${String(1200 + i * 137).padStart(4, '0')}`, driverName: drv.name, driverPhone: phone(), driverUserId: drv._id,
        stops, stopPoints: stops.map((st, j) => ({ name: st, ...offset(location, bearing + (j % 2 ? 4 : -4), kms[j]) })),
        billingType: 'TERM', monthlyFee: 1500, termFee: 4500 + i * 300, morningStart: `07:${String(5 + i * 5).padStart(2, '0')}`, eveningStart: '15:45',
        startPoint: stops[0], endPoint: 'School', distanceKm: Math.round(kms[0] * 1.3), durationMin: 30 + i * 3, status: 'ACTIVE', startWorkflow: 'FROM_CURRENT', runDays: 'MON_FRI' };
    });
    for (const s of students) if (s._bus >= 0) {
      const r = routes[s._bus], stop = pick(r.stops), pt = r.stopPoints.find((x) => x.name === stop);
      Object.assign(s, { transportRouteId: r._id, transportStop: stop, transportStatus: 'ACTIVE', transportFeeApplicable: true, _home: offset(pt, rand(360), 0.05 + R() * 0.35) });
      s.address = s.address.replace(/, [^,]+, Coimbatore - \d+$/, `, ${stop.replace(/ (Pirivu|East|Road)$/, '')}, Coimbatore`);
    }
    await put('transportRoutes', O.TransportRoute, routes);
    await put('studentRecords', Student, students.map(({ _bus, _ability, _att, _class, _home, ...s }) => s));
    await put('parentRecords', Parent, parents);
    await put('studentLocations', O.StudentLocation, students.filter((s) => s.transportRouteId).map((s) => ({ ...base, studentId: s._id, parentId: s.parentIds[0], address: s.address, lat: s._home.lat, lng: s._home.lng, status: 'CONFIRMED', source: 'GPS', confirmedAt: today })));

    // ---------- 6. holidays and events
    onProgress('Adding events, holidays and attendance');
    const holidays = [[`Independence Day`, utc(sy, 7, 15)], ['Gandhi Jayanti', utc(sy, 9, 2)], ['Quarterly exam holidays', utc(sy, 8, 28), utc(sy, 9, 4)], ['Christmas & half-yearly holidays', utc(sy, 11, 24), utc(sy + 1, 0, 1)],
      ['Pongal holidays', utc(sy + 1, 0, 14), utc(sy + 1, 0, 17)], ['Republic Day', utc(sy + 1, 0, 26)], ['May Day', utc(sy + 1, 4, 1)]];
    const events = [['School reopening day', utc(sy, 5, 2), 'Welcome back! Classes start at 8:45 AM.'], ['Investiture ceremony', utc(sy, 6, 18), 'School pupil leaders take charge.'], ['Independence Day celebration', utc(sy, 7, 14), 'Flag hoisting, cultural programme and quiz.'],
      ['Science exhibition', utc(sy, 10, 14), 'Children\'s Day science and innovation fair, Classes 3–12.'], ['Parent–teacher meeting', utc(sy, 11, 12), 'Discuss half-yearly progress with class teachers.'],
      ['Annual sports day', utc(sy + 1, 0, 24), 'Track events, march past and prize distribution.'], ['Annual day', utc(sy + 1, 1, 14), 'Cultural programme by all classes. Parents are invited.'], ['Graduation day – UKG', utc(sy + 1, 2, 20), 'UKG children celebrate moving to Class 1.']];
    await put('events', O.Event, [...holidays.map(([n, d, e]) => ({ ...base, name: n, type: 'HOLIDAY', date: d, endDate: e || d, description: 'School closed.' })),
      ...events.map(([n, d, desc]) => ({ ...base, name: n, type: 'EVENT', date: d, endDate: d, description: desc }))]);
    const isHoliday = (d) => holidays.some(([, a, b]) => d >= a && d <= (b || a));
    const schoolDays = [];
    for (let d = new Date(+today - DAY); schoolDays.length < 40 && d >= utc(sy, 5, 1); d = new Date(+d - DAY)) if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && !isHoliday(d)) schoolDays.unshift(new Date(d));

    // ---------- 7. attendance (students and staff, last 40 school days)
    const byClass = new Map(classes.map((c) => [String(c._id), students.filter((s) => String(s.classId) === String(c._id))]));
    const attendance = [];
    const rec = (personId, p) => { const fn = R() < p ? 'PRESENT' : 'ABSENT', an = fn === 'ABSENT' ? (R() < 0.15 ? 'PRESENT' : 'ABSENT') : (R() < 0.02 ? 'ABSENT' : 'PRESENT'); return { personId, forenoon: fn, afternoon: an, status: fn === an ? fn : 'PARTIAL' }; };
    for (const d of schoolDays) {
      for (const c of classes) attendance.push({ ...base, type: 'STUDENT', date: d, classId: c._id, updatedBy: tById.get(String(c.classTeacherId))?.userId || adminId, records: byClass.get(String(c._id)).map((s) => rec(s._id, s._att)) });
      attendance.push({ ...base, type: 'STAFF', date: d, updatedBy: adminId, records: teachers.map((t) => rec(t._id, 0.97)) });
    }
    await put('attendance', O.Attendance, attendance);

    // ---------- 8. fees (3 terms) with payments, plus bus fees
    onProgress('Creating fees and payments');
    const FEE = (n) => (n <= 0 ? 15000 : n <= 5 ? 24000 : n <= 8 ? 30000 : n <= 10 ? 36000 : 42000);
    const band = (n) => (n <= 0 ? 'Pre-primary' : n <= 5 ? 'Primary (1–5)' : n <= 8 ? 'Middle (6–8)' : n <= 10 ? 'Secondary (9–10)' : 'Higher secondary (11–12)');
    const terms = [['Term 1', 0.4, utc(sy, 5, 15)], ['Term 2', 0.3, utc(sy, 9, 15)], ['Term 3', 0.3, utc(sy + 1, 0, 15)]];
    const structures = [], invoices = [];
    let rcpt = 0;
    const receipt = () => `RCT-${code}-${String(++rcpt).padStart(5, '0')}`;
    const pay = (amount, due) => { const at = new Date(Math.min(+due + (rand(25) - 15) * DAY, +today - DAY)); return { amount, mode: weighted([['UPI', 45], ['CASH', 25], ['ONLINE', 20], ['CARD', 10]]), paidAt: at, receiptNo: receipt(), approvalStatus: 'APPROVED', approvedBy: adminId, approvedAt: at, ref: chance(0.5) ? `UTR${100000000 + rand(899999999)}` : undefined }; };
    const invoiceFor = (s, extra, amount, due) => {
      const past = due < today, r = R(), discount = chance(0.05) ? Math.round(amount * 0.1) : 0, net = amount - discount;
      let payments = [];
      if (past) { if (r < (due < utc(sy, 8, 1) ? 0.95 : 0.72)) payments = [pay(net, due)]; else if (r < 0.88) payments = [pay(Math.round(net / 2 / 100) * 100, due)]; }
      else if (r < 0.06) payments = [pay(net, new Date(+today - rand(10) * DAY))];
      const paid = payments.reduce((x, p) => x + p.amount, 0);
      invoices.push({ ...base, studentId: s._id, classId: s.classId, amount, discount, paid, dueDate: due, status: paid >= net ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID', payments, ...extra });
    };
    for (const n of [...new Set(classes.map((c) => c.n <= 0 ? 0 : c.n))]) {
      const cls = classes.filter((c) => (c.n <= 0 ? 0 : c.n) === n);
      const fs = { ...base, _id: ID(), name: `${n === 0 ? 'LKG / UKG' : `Class ${n}`} fees ${ayName}`, classId: cls[0]._id, classIds: cls.map((c) => c._id), academicYearId: ayId, components: terms.map(([t, part, due]) => ({ title: t, amount: Math.round(FEE(n) * part), dueDate: due })) };
      structures.push(fs);
      for (const c of cls) for (const s of byClass.get(String(c._id))) for (const comp of fs.components) invoiceFor(s, { structureId: fs._id, title: comp.title, category: 'FEES' }, comp.amount, comp.dueDate);
    }
    for (const s of students) if (s.transportRouteId) { const r = routes.find((x) => String(x._id) === String(s.transportRouteId)); for (const [t, , due] of terms) invoiceFor(s, { title: `Bus fee – ${t}`, category: 'TRANSPORT', routeId: r._id }, r.termFee, due); }
    await put('feeStructures', O.FeeStructure, structures);
    await put('feeInvoices', O.FeeInvoice, invoices);

    // ---------- 9. exams and marks
    onProgress('Creating exams and marks');
    const exams = [], marks = [];
    const EXAMS = [['Quarterly Examination', 'Term 1', utc(sy, 8, 14)], ['Half-Yearly Examination', 'Term 2', utc(sy, 11, 7)], ['Annual Examination', 'Term 3', utc(sy + 1, 2, 9)]];
    for (const [ename, term, start] of EXAMS) for (const c of classes) {
      const examSubs = c.subs.filter((s) => s.exam), days = [];
      for (let d = new Date(start); days.length < examSubs.length; d = new Date(+d + DAY)) if (d.getUTCDay() >= 1 && d.getUTCDay() <= 6) days.push(new Date(d));
      const endDate = days.at(-1), done = endDate < today;
      const ex = { ...base, _id: ID(), name: ename, classId: c._id, classIds: [c._id], academicYearId: ayId, term, startDate: days[0], endDate, published: done,
        schedule: examSubs.map((s, i) => ({ subjectId: s._id, date: days[i], startTime: '10:00', endTime: c.n <= 0 ? '11:00' : c.n <= 5 ? '12:00' : '13:00', maxMarks: s.maxMarks, passMarks: Math.round(s.maxMarks * 0.35) })) };
      exams.push(ex);
      if (done) for (const st of byClass.get(String(c._id))) for (const s of examSubs) {
        const absent = R() < 0.01, pct = Math.max(12, Math.min(100, st._ability + (R() - 0.5) * 24 + (term === 'Term 2' ? 2 : 0)));
        marks.push({ ...base, examId: ex._id, studentId: st._id, subjectId: s._id, marks: absent ? 0 : Math.round(pct * s.maxMarks / 100), absent });
      }
    }
    await put('exams', O.Exam, exams);
    await put('marks', O.Mark, marks);

    // ---------- 10. homework, daily activities, leave
    onProgress('Adding homework, activities and leave');
    const HW = { English: ['Write 10 new words with meanings', 'Read the lesson and answer the questions', 'Write a paragraph on "My favourite festival"'], Tamil: ['பாடத்தை இரண்டு முறை படிக்கவும்', 'Write the poem neatly in the notebook', 'புதிய சொற்களுக்கு பொருள் எழுதவும்'],
      Mathematics: ['Exercise problems 1 to 10', 'Practice the multiplication tables 2–12', 'Solve the worksheet given in class'], Science: ['Draw and label the diagram', 'Answer the back exercise questions', 'Collect 5 leaves and paste them in the scrapbook'],
      'Social Science': ['Mark the rivers on the outline map', 'Answer the chapter questions', 'Prepare notes on the lesson'], Physics: ['Solve the numerical problems', 'Write the derivation neatly'], Chemistry: ['Balance the given equations', 'Learn the periodic table groups'],
      Biology: ['Draw the labelled diagram of the heart'], Accountancy: ['Prepare the journal entries for the given problem'], Economics: ['Answer the 5-mark questions'], EVS: ['Draw your family and colour it'], Numbers: ['Write numbers 1 to 50'] };
    const homework = [], activities = [], leaves = [];
    for (const d of schoolDays.slice(-6)) for (const c of classes) {
      const subs = c.subs.filter((s) => HW[s.name]); for (const s of [pick(subs), pick(subs)].filter((x, i, a) => x && a.indexOf(x) === i))
        homework.push({ ...base, classId: c._id, subjectId: s._id, assignedTeacherId: s.teacherId, title: `${s.name}: ${pick(HW[s.name])}`, description: 'Complete in your notebook and bring it tomorrow.', dueDate: new Date(+d + DAY), createdAt: d });
    }
    const ACT = ['Colour the fruits worksheet', 'Story time: The Thirsty Crow', 'Clay modelling – animals', 'Rhymes with actions', 'Sand play and shapes', 'Show and tell – my favourite toy', 'Leaf printing', 'Number games with beads'];
    for (const d of schoolDays.slice(-10)) for (const c of classes.filter((x) => x.n <= 2)) activities.push({ ...base, classId: c._id, date: d, title: pick(ACT), notes: 'Children enjoyed the activity and took part well.' });
    for (let i = 0; i < 30; i++) {
      const s = pick(students), from = pick(schoolDays.slice(-25)), days = rand(3);
      leaves.push({ ...base, applicantType: 'STUDENT', applicantId: s._id, applicantName: s.name, classId: s.classId, academicYearId: ayId, leaveType: chance(0.85) ? 'LEAVE' : 'OD', fromDate: from, toDate: new Date(+from + days * DAY), reason: pick(['Fever', 'Family function', 'Hospital visit', 'Native place visit', 'Sports competition']), status: i < 24 ? 'APPROVED' : 'PENDING', decidedBy: i < 24 ? adminId : undefined });
    }
    for (let i = 0; i < 12; i++) {
      const t = pick(teachers), from = pick(schoolDays.slice(-25));
      leaves.push({ ...base, applicantType: 'STAFF', applicantId: t._id, applicantName: t.name, academicYearId: ayId, leaveType: i % 5 === 4 ? 'PERMISSION' : 'LEAVE', fromDate: from, toDate: from, reason: pick(['Personal work', 'Medical', 'Family function', 'Bank work']), status: i < 9 ? 'APPROVED' : 'PENDING', decidedBy: i < 9 ? adminId : undefined, ...(i % 5 === 4 ? { fromTime: '14:00', toTime: '15:30', durationHours: 1.5 } : {}) });
    }
    await put('homework', O.Homework, homework);
    await put('dailyActivities', O.DailyActivity, activities);
    await put('leaves', O.Leave, leaves);

    // ---------- 11. payroll (the last two months, paid)
    onProgress('Running payroll');
    const payroll = [];
    for (const back of [2, 1]) {
      const m = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1)), month = `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
      const monthDays = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)).getUTCDate();
      for (const t of teachers) {
        const lopDays = chance(0.1) ? 1 : 0;
        const p = computePay({ basic: t.basicSalary, hra: t.hra, da: t.da, otherAllowances: t.salaryAllowances, lopDays, monthDays, pfApplicable: t.pfApplicable, esiApplicable: t.esiApplicable, professionalTax: t.professionalTax, tdsMonthly: t.tdsMonthly });
        payroll.push({ ...base, teacherId: t._id, teacherName: t.name, staffId: t.staffId, designation: t.staffCategory === 'OFFICE_STAFF' ? 'Office staff' : 'Teacher', month, monthDays, basic: t.basicSalary, hra: t.hra, da: t.da, otherAllowances: t.salaryAllowances,
          allowances: t.hra + t.da + t.salaryAllowances, deductions: 0, lopDays, gross: p.gross, earned: p.earned, paidDays: p.paidDays, pf: p.pf, esi: p.esi, pt: p.pt, tds: p.tds, totalDeductions: p.totalDeductions, employerPf: p.employerPf, employerEsi: p.employerEsi, net: p.net,
          status: 'PAID', paidAt: new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1)) });
      }
    }
    await put('payroll', O.Payroll, payroll);

    // ---------- 12. a sample for every other module
    onProgress('Adding samples for the other modules');
    const INV = [['Whiteboard markers', 'Stationery', 240, 50, 'pcs'], ['A4 paper bundles', 'Stationery', 80, 20, 'bundles'], ['Chalk boxes', 'Stationery', 150, 30, 'boxes'], ['Notebooks (long size)', 'Stationery', 600, 100, 'pcs'], ['Footballs', 'Sports', 12, 4, 'pcs'],
      ['Cricket kits', 'Sports', 4, 2, 'sets'], ['Badminton rackets', 'Sports', 20, 6, 'pcs'], ['Microscopes', 'Science lab', 18, 5, 'pcs'], ['Beakers 250 ml', 'Science lab', 90, 20, 'pcs'], ['Test tubes', 'Science lab', 300, 60, 'pcs'], ['Desktop computers', 'Computer lab', 40, 2, 'pcs'],
      ['Projectors', 'Electronics', 14, 2, 'pcs'], ['First aid kits', 'Health', 10, 4, 'kits'], ['Hand sanitiser 5 L', 'Housekeeping', 6, 3, 'cans'], ['Floor cleaner 5 L', 'Housekeeping', 3, 4, 'cans'], ['Student desks', 'Furniture', 1100, 20, 'pcs'], ['Library books', 'Library', 6200, 0, 'books'],
      ['School diaries', 'Stationery', 120, 50, 'pcs'], ['Tamil Nadu flags', 'Events', 30, 10, 'pcs'], ['Bus first aid boxes', 'Transport', 6, 6, 'boxes']];
    await put('inventory', O.InventoryItem, INV.map(([n, cat, q, min, unit]) => ({ ...base, name: n, category: cat, quantity: q, minStock: min, unit })));
    const notices = [['Half-yearly results published', 'Half-yearly exam marks are now available in the app. Please check your child\'s report card.', 'PARENTS'], ['Christmas & half-yearly holidays', `School will remain closed from 24 December. Classes reopen on 2 January ${sy + 1}.`, 'ALL'],
      ['Term 3 fee reminder', `Term 3 fees are due on 15 January ${sy + 1}. Pay online in the app to avoid the queue.`, 'PARENTS'], ['Staff meeting', 'All teachers: staff meeting on Friday at 3:45 PM in the conference hall.', 'TEACHERS'],
      ['Annual sports day', 'House-wise practice begins next week. Students must bring their PT uniform.', 'STUDENTS'], ['Science exhibition winners', 'Congratulations to all participants of the science exhibition!', 'ALL']];
    await put('notifications', O.Notification, notices.map(([title, body, audience], i) => ({ ...base, title, body, audience, createdAt: new Date(+today - (i + 1) * 2 * DAY), pushedAt: new Date(+today - (i + 1) * 2 * DAY) })));
    await put('meetings', O.Meeting, [['Parent–teacher meeting (online)', 5, 'PARENTS'], ['Monthly staff review', 9, 'TEACHERS'], ['Class 12 board exam orientation', 14, 'STUDENTS']].map(([title, inDays, audience]) => ({ ...base, title, scheduledAt: new Date(+today + inDays * DAY + 10 * 36e5), link: 'https://meet.google.com/demo-meet-link', audience })));
    const teach = teachers.filter((t) => t.staffCategory === 'TEACHER'), seniorCls = classes.filter((c) => c.n >= 10);
    await put('extraSessions', O.ExtraSession, [['ACADEMIC', 'Board exam special class – Mathematics', seniorCls.filter((c) => c.n === 10), ['MONDAY', 'WEDNESDAY', 'FRIDAY'], '15:40', '16:40'], ['ACADEMIC', 'NEET / JEE foundation', seniorCls.filter((c) => c.n >= 11 && c.section !== 'C'), ['TUESDAY', 'THURSDAY'], '15:40', '17:00'],
      ['NON_ACADEMIC', 'Chess club', classes.filter((c) => c.n >= 3 && c.n <= 8), ['SATURDAY'], '09:00', '10:30'], ['NON_ACADEMIC', 'Bharatanatyam', classes.filter((c) => c.n >= 1 && c.n <= 9), ['WEDNESDAY'], '15:40', '16:40']]
      .map(([category, n, cls, daysOfWeek, startTime, endTime]) => ({ ...base, category, name: n, classIds: cls.map((c) => c._id), staffId: pick(teach)._id, daysOfWeek, startTime, endTime, durationMinutes: (Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3))) - (Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3))), status: 'ACTIVE' })));
    const xc = [];
    for (let i = 0; i < 60; i++) { const s = pick(students.filter((x) => x._class.n >= 3)); xc.push({ ...base, studentId: s._id, classId: s.classId, activity: pick(['100 m race', 'Chess', 'Elocution (Tamil)', 'Drawing', 'Quiz', 'Kho-Kho', 'Carnatic music', 'Science model', 'Kabaddi', 'Essay writing']), category: pick(['SPORTS', 'ARTS', 'MUSIC', 'COMPETITION', 'CLUBS']), level: weighted([['SCHOOL', 60], ['ZONE', 20], ['DISTRICT', 14], ['STATE', 6]]), position: pick(['First', 'Second', 'Third', 'Participation']), date: pick(schoolDays) }); }
    await put('extraCurricular', O.ExtraCurricular, xc);
    await put('portfolio', O.Portfolio, xc.slice(0, 25).map((x) => ({ ...base, studentId: x.studentId, classId: x.classId, category: 'Achievement', title: `${x.position} place – ${x.activity}`, description: `Won ${x.position.toLowerCase()} place at ${x.level.toLowerCase()} level.`, date: x.date })));
    await put('certificates', O.Certificate, students.filter((s) => s._class.n >= 9).slice(0, 12).map((s, i) => ({ ...base, studentId: s._id, type: i % 3 === 2 ? 'CONDUCT' : 'BONAFIDE', serialNo: `${code}/BC/${sy}/${String(i + 1).padStart(3, '0')}`, issuedOn: new Date(+today - (i + 2) * DAY), remark: i % 3 === 2 ? 'Good' : 'For bank account opening' })));
    await put('admissions', Admission, Array.from({ length: 18 }, (_, i) => { const female = chance(0.5), cls = pick(['LKG', 'LKG', 'LKG', 'UKG', 'Class 1', 'Class 6', 'Class 11']);
      return { ...base, applicantName: `${female ? pick(GIRLS) : pick(BOYS)} ${pick(INITIALS)}`, gender: female ? 'FEMALE' : 'MALE', dob: utc(sy + 1 - (cls === 'LKG' ? 4 : cls === 'UKG' ? 5 : cls === 'Class 1' ? 6 : cls === 'Class 6' ? 11 : 16), rand(12), 1 + rand(28)), appliedClass: cls, ...(cls === 'Class 11' ? { appliedGroup: pick(['Bio-Maths', 'Computer Science', 'Accounts']) } : {}),
        parentName: `${pick(FATHERS)} ${pick(INITIALS)}`, parentOccupation: pick(JOBS), phone: phone(), email: `applicant${i + 1}@${domain}`, address: `${1 + rand(90)}, ${pick(STREETS)}, ${pick(AREAS)[0]}, Coimbatore`, source: weighted([['OFFLINE', 40], ['ONLINE', 40], ['WEBSITE', 20]]), applicationNo: `APP${sy + 1}${String(i + 1).padStart(3, '0')}`,
        status: weighted([['APPLIED', 45], ['SHORTLISTED', 25], ['APPROVED', 20], ['REJECTED', 10]]), createdAt: new Date(+today - rand(40) * DAY) }; }));
    await put('visitors', O.Visitor, Array.from({ length: 12 }, (_, i) => { const at = new Date(+pick(schoolDays.slice(-8)) + (9 + rand(6)) * 36e5), out = i > 1;
      return { ...base, name: `${pick(T_MALE.concat(T_FEMALE))} ${pick(T_SECOND)}`, phone: phone(), purpose: pick(['Meet class teacher', 'Admission enquiry', 'Fee payment', 'Vendor delivery', 'Collect child early', 'Interview']), personToVisit: pick(['Principal', 'Office', 'Class teacher', 'Accountant']), entryAt: at, exitAt: out ? new Date(+at + (20 + rand(60)) * 6e4) : undefined, status: out ? 'CHECKED_OUT' : 'ON_CAMPUS' }; }));
    await put('gatePasses', O.GatePass, Array.from({ length: 8 }, (_, i) => { const s = pick(students), at = new Date(+pick(schoolDays.slice(-6)) + (11 + rand(3)) * 36e5);
      return { ...base, studentId: s._id, classId: s.classId, reason: pick(['Doctor appointment', 'Feeling unwell', 'Family emergency', 'Passport office visit']), requestedAt: at, status: i < 6 ? 'APPROVED' : 'PENDING', decidedBy: i < 6 ? adminId : undefined, decidedAt: i < 6 ? new Date(+at + 6e5) : undefined, exitAt: i < 5 ? new Date(+at + 18e5) : undefined }; }));
    await put('maintenance', O.MaintenanceRequest, [['Class 7 B', 'Electrical', 'Two ceiling fans not working'], ['Chemistry lab', 'Plumbing', 'Water leak under the wash basin'], ['Ground floor toilets', 'Plumbing', 'Flush tank repair'], ['Computer lab', 'IT', 'Three systems not booting'], ['LKG A', 'Carpentry', 'Broken cupboard door'], ['Main gate', 'Civil', 'Paint the gate before annual day']]
      .map(([location, category, description], i) => ({ ...base, location, category, description, assignedStaffId: teachers.find((t) => t.staffCategory === 'OFFICE_STAFF')?._id, status: ['PENDING', 'IN_PROGRESS', 'COMPLETED'][i % 3], startDate: new Date(+today - (i + 1) * 3 * DAY), ...(i % 3 === 2 ? { completedAt: new Date(+today - i * DAY), resolutionNotes: 'Fixed and checked.' } : {}) })));
    const parentUsers = users.filter((u) => u.role === 'PARENT');
    await put('feedback', O.Feedback, Array.from({ length: 10 }, (_, i) => { const pu = parentUsers[rand(parentUsers.length)], par = parents.find((p) => String(p.userId) === String(pu._id)), st = students.find((s) => String(s._id) === String(par.studentIds[0])); const rating = 3 + rand(3);
      return { ...base, reporterUserId: pu._id, reporterRole: 'PARENT', studentId: st._id, classId: st.classId, category: pick(['ACADEMIC', 'TEACHING', 'FACILITIES', 'TRANSPORT']), rating, subject: pick(['Good teaching this term', 'Bus timing', 'Homework load', 'Clean campus', 'Sports facilities']), message: rating >= 4 ? 'Very happy with the school. Thank you!' : 'Please look into this.', status: i < 4 ? 'RESOLVED' : 'OPEN', ...(i < 4 ? { adminReply: 'Thank you for your feedback.', reviewedBy: adminId, reviewedAt: today } : {}) }; }));

    // ---------- 13. logins (one insert, password already hashed)
    onProgress('Creating logins');
    await put('users', User, users.map((u) => ({ ...u, email: u.email.toLowerCase(), classIds: u.classIds || [] })));   // insertMany does not run the save hook, so the hash is kept
    counts.logins = users.length;

    const teacherCount = teachers.filter((t) => t.staffCategory === 'TEACHER').length;
    onProgress('Done');
    return {
      schoolId, code, name, academicYear: ayName, domain, unplacedPeriods: unplaced,
      totals: { classes: classes.length, students: students.length, parents: parents.length, teachers: teacherCount, officeStaff: teachers.length - teacherCount, subjects: subjects.length, timetablePeriods: periods.length, ...counts },
      logins: [
        { role: 'School Admin', email: `admin@${domain}` }, { role: 'Principal', email: `principal@${domain}` }, { role: 'Correspondent', email: `correspondent@${domain}` },
        { role: `Teacher (class teacher of ${teachers.find((t) => t.classTeacherOf)?.classTeacherOf || 'a class'})`, email: teachers.find((t) => t.classTeacherOf)?.email },
        { role: `Parent of ${students[0].name} (${students[0]._class.name} ${students[0]._class.section})`, email: `p0001@${domain}` },
        { role: `Student – ${students.find((s) => s._class.n >= 6)?.name} (${students.find((s) => s._class.n >= 6)?._class.name} ${students.find((s) => s._class.n >= 6)?._class.section})`, email: `s${String(students.findIndex((s) => s._class.n >= 6) + 1).padStart(4, '0')}@${domain}` },
        { role: 'Bus driver (Route 1)', email: `driver1@${domain}` },
      ],
      pattern: `Teachers t001@${domain} … · Parents p0001@${domain} … (same number as the admission no.) · Students (Class 6–12) s0301@${domain} … · Drivers driver1–6@${domain}`,
    };
  } catch (e) {
    await deleteDemoSchool(schoolId, { force: true }).catch(() => {});
    throw e;
  }
}

/** Delete a demo school and everything in it. Only schools made by the demo generator can be deleted this way. */
export async function deleteDemoSchool(schoolId, { force = false } = {}) {
  const school = await School.findById(schoolId).select('isDemo name').lean();
  if (!school && !force) throw Object.assign(new Error('School not found.'), { status: 404 });
  if (school && !school.isDemo && !force) throw Object.assign(new Error('Only demo schools can be deleted here.'), { status: 400 });
  let removed = 0;
  for (const name of mongoose.modelNames()) {
    if (name === 'School') continue;
    const M = mongoose.model(name);
    if (!M.schema.path('schoolId')) continue;
    const r = await M.deleteMany({ schoolId });
    removed += r?.deletedCount || 0;
  }
  await School.deleteOne({ _id: schoolId });
  return { removed, name: school?.name };
}
