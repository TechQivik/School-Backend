// Board-wise grading. Add a board = add a function; the exam module stays common.
const pct = (m, max) => (max ? (m / max) * 100 : 0);
const cbse = (p) => (p >= 91 ? 'A1' : p >= 81 ? 'A2' : p >= 71 ? 'B1' : p >= 61 ? 'B2' : p >= 51 ? 'C1' : p >= 41 ? 'C2' : p >= 33 ? 'D' : 'E');
const matric = (p) => (p >= 90 ? 'A+' : p >= 80 ? 'A' : p >= 70 ? 'B+' : p >= 60 ? 'B' : p >= 50 ? 'C' : p >= 35 ? 'D' : 'F');
const icse = (p) => (p >= 90 ? 'A*' : p >= 80 ? 'A' : p >= 70 ? 'B' : p >= 60 ? 'C' : p >= 50 ? 'D' : p >= 40 ? 'E' : 'F');
const igcse = (p) => (p >= 90 ? 'A*' : p >= 80 ? 'A' : p >= 70 ? 'B' : p >= 60 ? 'C' : p >= 50 ? 'D' : p >= 40 ? 'E' : p >= 30 ? 'F' : 'G');
const BOARD_GRADER = { CBSE: cbse, MATRIC: matric, STATE: matric, ICSE: icse, ISC: icse, IGCSE: igcse };
export const gradeFor = (board, marks, max) => (BOARD_GRADER[board] || matric)(pct(marks, max));
export const percentage = pct;

const SCALES = {
  CBSE: [['A1', 91], ['A2', 81], ['B1', 71], ['B2', 61], ['C1', 51], ['C2', 41], ['D', 33], ['E', 0]],
  MATRIC: [['A+', 90], ['A', 80], ['B+', 70], ['B', 60], ['C', 50], ['D', 35], ['F', 0]],
  ICSE: [['A*', 90], ['A', 80], ['B', 70], ['C', 60], ['D', 50], ['E', 40], ['F', 0]],
  IGCSE: [['A*', 90], ['A', 80], ['B', 70], ['C', 60], ['D', 50], ['E', 40], ['F', 30], ['G', 0]],
};
SCALES.STATE = SCALES.MATRIC; SCALES.ISC = SCALES.ICSE;
/** Grade bands of a board, highest first: [{ grade, min }] (min = lowest % for that grade). */
export const gradeScale = (board) => (SCALES[board] || SCALES.MATRIC).map(([grade, min]) => ({ grade, min }));
