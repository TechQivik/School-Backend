const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  SCHOOL_ADMIN: 'School Admin',
  TEACHER: 'Teacher',
  PARENT: 'Parent',
  STUDENT: 'Student',
};

export const roleLabel = (role?: string | null) => (role ? ROLE_LABELS[role] || role : '');

export function initials(name?: string | null): string {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function greeting(d = new Date()): string {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export const todayLabel = (d = new Date()) =>
  d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Soft colour pair for avatars/icons, picked from a string so it stays stable. */
const PALETTE = [
  ['#e8efff', '#1447e6'], ['#e6f7ff', '#0284c7'], ['#e8f8ee', '#15803d'], ['#f3ecff', '#7c3aed'],
  ['#fff5e0', '#b45309'], ['#ffeef3', '#be185d'], ['#e6faf7', '#0f766e'], ['#eef2f7', '#334155'],
];
export function tint(key: string): { bg: string; fg: string } {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [bg, fg] = PALETTE[h % PALETTE.length];
  return { bg, fg };
}

export function chipClass(v: unknown): string {
  const s = String(v).toUpperCase();
  if (['APPROVED', 'PAID', 'ACTIVE', 'TRUE', 'ENROLLED', 'PRESENT', 'PUBLISHED'].includes(s)) return 'success';
  if (['REJECTED', 'UNPAID', 'INACTIVE', 'SUSPENDED', 'ABSENT', 'OVERDUE'].includes(s)) return 'danger';
  if (['PENDING', 'PARTIAL', 'APPLIED', 'SHORTLISTED', 'LATE'].includes(s)) return 'warning';
  return 'info';
}
