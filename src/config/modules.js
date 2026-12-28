
// Single source of truth: every sellable module a plan can include.
export const MODULES = [
  'STUDENTS', 'TEACHERS', 'PARENTS', 'ADMISSIONS',
  'ACADEMIC_YEAR', 'STUDENT_ATTENDANCE', 'STAFF_ATTENDANCE',
  'DAILY_ACTIVITIES', 'HOMEWORK', 'LEAVE', 'EXAMS', 'FEES',
  'TIMETABLE', 'ONLINE_PAYMENT', 'CHAT', 'NOTIFICATIONS',
  'TRANSPORT', 'PAYROLL', 'INVENTORY', 'EVENTS',
  'CERTIFICATES', 'PORTFOLIO', 'ONLINE_ADMISSION',
  'MEETINGS', 'REPORTS', 'WEBSITE', 'MULTI_BRANCH',
  'AI_ASSISTANT', 'EXTRA_CURRICULAR', 'FEEDBACK',
  'EXTRA_SESSIONS', 'VISITORS', 'GATE_PASSES', 'MAINTENANCE',
  'LOGISTICS',   // Transport Logistics add-on (needs TRANSPORT): vehicles, crew, fuel, maintenance, expenses, safety, AI
];

// Boards supported platform-wide.
export const BOARDS = [
  'MATRIC', 'CBSE', 'ICSE', 'ISC', 'STATE', 'IGCSE'
];

// Modules included in another module's plan but still configurable in role permissions.
export const INCLUDED_WITH = {
  CLASSES: 'STUDENTS',
  MARKS: 'EXAMS',
  QUESTION_PAPERS: 'EXAMS',
  FEEDBACK: 'REPORTS',
};

// Settings saved before an included child had its own row follow its parent's permissions.
export const INHERIT_ACCESS = {
  CLASSES: 'STUDENTS',
};

// Expand subscribed parent modules into their child modules.
export function expandModules(modules = []) {
  const expanded = new Set(
    Array.isArray(modules) ? modules : []
  );

  let changed = true;

  while (changed) {
    changed = false;

    for (const [child, parent] of Object.entries(INCLUDED_WITH)) {
      if (expanded.has(parent) && !expanded.has(child)) {
        expanded.add(child);
        changed = true;
      }
    }
  }

  return expanded;
}
