/** School Admin extra screens (menu + home tiles). Each shows only when it makes sense for the plan. */
export function adminLinks(modules: Set<string>): { title: string; url: string; icon: string }[] {
  const list: { title: string; url: string; icon: string }[] = [];
  if (modules.has('REPORTS')) list.push({ title: 'Reports', url: '/reports', icon: 'stats-chart-outline' });
  if (modules.has('MULTI_BRANCH')) list.push({ title: 'Branches', url: '/branches', icon: 'git-branch-outline' });
  list.push({ title: 'Roles & access', url: '/roles', icon: 'shield-checkmark-outline' });
  list.push({ title: 'Teacher access', url: '/teacher-access', icon: 'person-circle-outline' });
  list.push({ title: 'School settings', url: '/school-settings', icon: 'settings-outline' });
  return list;
}
