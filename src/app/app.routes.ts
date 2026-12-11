import { Routes } from '@angular/router';
import { aiGuard, authGuard, familyMatch, guestGuard, schoolAdminGuard, schoolGuard, superAdminGuard } from './core/guards';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./pages/login/login.page').then((m) => m.LoginPage) },

  // School users: admin, teacher, parent, student
  // Parents & students: colourful home, Ask Qivi (AI) and Play & Learn
  { path: 'home', canMatch: [familyMatch], canActivate: [schoolGuard], loadComponent: () => import('./pages/family/family-home.page').then((m) => m.FamilyHomePage) },
  { path: 'ai', canActivate: [aiGuard], loadComponent: () => import('./pages/family/ai-chat.page').then((m) => m.AiChatPage) },
  { path: 'learn', canActivate: [schoolGuard], loadComponent: () => import('./pages/family/learn.page').then((m) => m.LearnPage) },
  { path: 'learn/math', canActivate: [schoolGuard], loadComponent: () => import('./pages/family/games/math.page').then((m) => m.MathPage) },
  { path: 'learn/quiz', canActivate: [aiGuard], loadComponent: () => import('./pages/family/games/quiz.page').then((m) => m.QuizPage) },
  { path: 'learn/words', canActivate: [aiGuard], loadComponent: () => import('./pages/family/games/words.page').then((m) => m.WordsPage) },
  { path: 'learn/hangman', canActivate: [aiGuard], loadComponent: () => import('./pages/family/games/hangman.page').then((m) => m.HangmanPage) },
  { path: 'learn/memory', canActivate: [schoolGuard], loadComponent: () => import('./pages/family/games/memory.page').then((m) => m.MemoryPage) },
  { path: 'learn/tables', canActivate: [schoolGuard], loadComponent: () => import('./pages/family/games/tables.page').then((m) => m.TablesPage) },
  { path: 'learn/patterns', canActivate: [schoolGuard], loadComponent: () => import('./pages/family/games/patterns.page').then((m) => m.PatternsPage) },
  { path: 'learn/helper', canActivate: [aiGuard], loadComponent: () => import('./pages/family/games/helper.page').then((m) => m.HelperPage) },

  { path: 'home', canActivate: [schoolGuard], loadComponent: () => import('./pages/home/home.page').then((m) => m.HomePage) },
  { path: 'attendance', canActivate: [schoolGuard], loadComponent: () => import('./pages/attendance/attendance.page').then((m) => m.AttendancePage) },
  { path: 'm/:key', canActivate: [schoolGuard], loadComponent: () => import('./pages/module-list/module-list.page').then((m) => m.ModuleListPage) },
  { path: 'm/:key/new', canActivate: [schoolGuard], loadComponent: () => import('./pages/module-form/module-form.page').then((m) => m.ModuleFormPage) },
  { path: 'm/:key/:id/edit', canActivate: [schoolGuard], loadComponent: () => import('./pages/module-form/module-form.page').then((m) => m.ModuleFormPage) },
  { path: 'm/:key/:id', canActivate: [schoolGuard], loadComponent: () => import('./pages/module-detail/module-detail.page').then((m) => m.ModuleDetailPage) },

  // School Admin: create / block logins for teachers, parents and students
  { path: 'users', canActivate: [schoolAdminGuard], loadComponent: () => import('./pages/users/users.page').then((m) => m.UsersPage) },
  { path: 'users/new', canActivate: [schoolAdminGuard], loadComponent: () => import('./pages/users/user-form.page').then((m) => m.UserFormPage) },

  // School Admin: settings, reports, branches, teacher permissions
  { path: 'school-settings', canActivate: [schoolAdminGuard], loadComponent: () => import('./pages/school/school-settings.page').then((m) => m.SchoolSettingsPage) },
  { path: 'reports', canActivate: [schoolAdminGuard], loadComponent: () => import('./pages/school/reports.page').then((m) => m.SchoolReportsPage) },
  { path: 'branches', canActivate: [schoolAdminGuard], loadComponent: () => import('./pages/school/branches.page').then((m) => m.BranchesPage) },
  { path: 'teacher-access', canActivate: [schoolAdminGuard], loadComponent: () => import('./pages/shared/teacher-access.page').then((m) => m.TeacherAccessPage) },
  { path: 'roles', canActivate: [schoolAdminGuard], loadComponent: () => import('./pages/shared/roles.page').then((m) => m.RolesPage) },

  // Super Admin
  { path: 'admin', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/admin-dashboard.page').then((m) => m.AdminDashboardPage) },
  { path: 'admin/schools', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/schools.page').then((m) => m.SchoolsPage) },
  { path: 'admin/schools/new', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/school-form.page').then((m) => m.SchoolFormPage) },
  { path: 'admin/plans', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/plans.page').then((m) => m.PlansPage) },
  { path: 'admin/plans/new', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/plan-form.page').then((m) => m.PlanFormPage) },
  { path: 'admin/plans/:id', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/plan-form.page').then((m) => m.PlanFormPage) },
  { path: 'admin/users', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/admin-users.page').then((m) => m.AdminUsersPage) },
  { path: 'admin/teacher-access', canActivate: [superAdminGuard], data: { platform: true }, loadComponent: () => import('./pages/shared/teacher-access.page').then((m) => m.TeacherAccessPage) },
  { path: 'admin/roles', canActivate: [superAdminGuard], data: { platform: true }, loadComponent: () => import('./pages/shared/roles.page').then((m) => m.RolesPage) },
  { path: 'admin/reports', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/platform-reports.page').then((m) => m.PlatformReportsPage) },
  { path: 'admin/settings', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/platform-settings.page').then((m) => m.PlatformSettingsPage) },
  { path: 'admin/subscriptions', canActivate: [superAdminGuard], loadComponent: () => import('./pages/admin/subscriptions.page').then((m) => m.SubscriptionsPage) },

  { path: 'profile', canActivate: [authGuard], loadComponent: () => import('./pages/profile/profile.page').then((m) => m.ProfilePage) },
  { path: '**', redirectTo: 'home' },
];
