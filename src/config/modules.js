// Single source of truth: every sellable module a plan can include.
export const MODULES = [
  'STUDENTS','TEACHERS','PARENTS','ADMISSIONS','ACADEMIC_YEAR','STUDENT_ATTENDANCE','STAFF_ATTENDANCE',
  'DAILY_ACTIVITIES','HOMEWORK','LEAVE','EXAMS','FEES','TIMETABLE','ONLINE_PAYMENT','CHAT','NOTIFICATIONS',
  'TRANSPORT','PAYROLL','INVENTORY','EVENTS','CERTIFICATES','PORTFOLIO','ONLINE_ADMISSION','MEETINGS',
  'REPORTS','WEBSITE','MULTI_BRANCH','AI_ASSISTANT',
];
// Boards supported platform-wide; grading differs per board.
export const BOARDS = ['MATRIC', 'CBSE', 'ICSE', 'ISC', 'STATE', 'IGCSE'];

// Modules that are not sold separately: they come free with another module of the plan, but still get
// their own row in User roles / Teacher access. CLASSES (classes & sections) comes with STUDENTS.
export const INCLUDED_WITH = { CLASSES: 'STUDENTS', MARKS: 'EXAMS', QUESTION_PAPERS: 'EXAMS' };
// Access settings saved before a row existed follow the parent row (only for rows split out of an existing one).
export const INHERIT_ACCESS = { CLASSES: 'STUDENTS' };
// Plan modules + every module that comes with them.
export function expandModules(list = []) {
  const set = new Set(list);
  for (const [child, parent] of Object.entries(INCLUDED_WITH)) if (set.has(parent)) set.add(child);
  return set;
}
