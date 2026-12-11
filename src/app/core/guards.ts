import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

// Note: inject() must run before any `await`, so services are grabbed first.

export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.restore();
  return user ? true : router.parseUrl('/login');
};

export const superAdminGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.restore();
  if (!user) return router.parseUrl('/login');
  return user.role === 'SUPER_ADMIN' ? true : router.parseUrl('/home');
};

export const schoolGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.restore();
  if (!user) return router.parseUrl('/login');
  return user.role !== 'SUPER_ADMIN' ? true : router.parseUrl('/admin');
};

export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.restore();
  return user ? router.parseUrl(auth.homeUrl()) : true;
};

export const schoolAdminGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.restore();
  if (!user) return router.parseUrl('/login');
  return user.role === 'SCHOOL_ADMIN' ? true : router.parseUrl(auth.homeUrl());
};

/** Matches only for parents and students, so they get the family Home / AI / Learn screens. */
export const familyMatch: CanMatchFn = async () => {
  const auth = inject(AuthService);
  const user = await auth.restore();
  return user?.role === 'PARENT' || user?.role === 'STUDENT';
};

/** Opens AI pages only when the school's plan includes the AI Assistant. */
export const aiGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.restore();
  if (!user) return router.parseUrl('/login');
  if (user.role === 'SUPER_ADMIN') return router.parseUrl('/admin');
  if (!auth.modules().size) await auth.loadModules();
  return auth.modules().has('AI_ASSISTANT') ? true : router.parseUrl('/home');
};
