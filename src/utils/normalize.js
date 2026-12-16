// Text clean-up applied to every record saved through the generic CRUD routes, so lists and dropdowns
// always look tidy no matter how the user typed it ("grade 5" -> "Grade 5", section "b" -> "B").
const WORD_KEYS = new Set(['name', 'applicantName', 'guardianName', 'driverName', 'title', 'category', 'occupation', 'qualification', 'appliedClass', 'term', 'activity', 'position']);
const FIRST_KEYS = new Set(['reason', 'description', 'notes', 'body', 'address', 'achievement', 'remarks', 'remark']);
const UPPER_KEYS = new Set(['section']);

// Capital letter at the start of every word. Other letters are left alone ("B.Sc", "McDonald" stay as typed).
export const capWords = (s) => s.replace(/(^|[\s(\-/])([a-z])/g, (_, p, c) => p + c.toUpperCase());
export const capFirst = (s) => s.replace(/^(\s*)([a-z])/, (_, p, c) => p + c.toUpperCase());

export function normalizeText(key, value) {
  if (typeof value !== 'string') return value;
  const v = value.trim().replace(/\s{2,}/g, ' ');
  if (UPPER_KEYS.has(key)) return v.toUpperCase();
  if (WORD_KEYS.has(key)) return capWords(v);
  if (FIRST_KEYS.has(key)) return capFirst(v);
  return value;
}

// "8.50", "8:5", "08:50", "8:50 PM" -> "HH:MM" (24h). Returns null when it is not a time.
export function normalizeTime(v) {
  if (v === undefined || v === null || v === '') return '';
  const m = String(v).trim().match(/^(\d{1,2})[.:](\d{1,2})\s*([AaPp][Mm])?$/);
  if (!m) return null;
  let h = +m[1]; const min = +m[2]; const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
