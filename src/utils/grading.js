// Board-wise grading. Add a board = add a function; the exam module stays common.
const pct = (m, max) => (max ? (m / max) * 100 : 0);
const cbse = (p) => (p >= 91 ? 'A1' : p >= 81 ? 'A2' : p >= 71 ? 'B1' : p >= 61 ? 'B2' : p >= 51 ? 'C1' : p >= 41 ? 'C2' : p >= 33 ? 'D' : 'E');
const matric = (p) => (p >= 90 ? 'A+' : p >= 80 ? 'A' : p >= 70 ? 'B+' : p >= 60 ? 'B' : p >= 50 ? 'C' : p >= 35 ? 'D' : 'F');
const icse = (p) => (p >= 90 ? 'A*' : p >= 80 ? 'A' : p >= 70 ? 'B' : p >= 60 ? 'C' : p >= 50 ? 'D' : p >= 40 ? 'E' : 'F');
const igcse = (p) => (p >= 90 ? 'A*' : p >= 80 ? 'A' : p >= 70 ? 'B' : p >= 60 ? 'C' : p >= 50 ? 'D' : p >= 40 ? 'E' : p >= 30 ? 'F' : 'G');
const BOARD_GRADER = { CBSE: cbse, MATRIC: matric, STATE: matric, ICSE: icse, ISC: icse, IGCSE: igcse };
export const gradeFor = (board, marks, max) => (BOARD_GRADER[board] || matric)(pct(marks, max));
export const percentage = pct;
