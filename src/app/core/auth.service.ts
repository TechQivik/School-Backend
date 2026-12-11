import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NavController } from '@ionic/angular';
import { Preferences } from '@capacitor/preferences';
import { ApiError, ApiService } from './api.service';

export type Role = 'SUPER_ADMIN' | 'SCHOOL_ADMIN' | 'TEACHER' | 'PARENT' | 'STUDENT';
export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  schoolId?: string | null;
  branchId?: string | null;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(ApiService);
  private router = inject(Router);
  private nav = inject(NavController);

  readonly user = signal<User | null>(null);
  /** Modules unlocked by the school's subscription plan. */
  readonly modules = signal<Set<string>>(new Set());
  /** What this role may do per module (view / create / edit / delete), from the school's role settings. */
  readonly permissions = signal<Record<string, string[]> | null>(null);
  /** Subscription end date of the school (from /school/tenant). */
  readonly planEnds = signal<string | null>(null);
  /** Modules this login may open: in the school's plan AND "View" allowed by the role settings. */
  readonly viewable = computed(() => {
    const perms = this.permissions();
    return new Set([...this.modules()].filter((m) => !perms || !Array.isArray(perms[m]) || perms[m].includes('view')));
  });
  /** Message to show on the login screen after the server ended the session (school suspended, maintenance…). */
  readonly notice = signal('');
  readonly isSuperAdmin = computed(() => this.user()?.role === 'SUPER_ADMIN');

  private restored?: Promise<User | null>;

  constructor() {
    this.api.onUnauthorized = () => this.clear(true);
    this.api.onBlocked = (m) => this.blocked(m);
  }

  /** Restores the session saved on the device (runs once at startup). */
  restore(): Promise<User | null> {
    this.restored ??= (async () => {
      if (!(await this.api.loadToken())) return null;
      try {
        const r = await this.api.get('/auth/me');
        this.user.set(r.data.user);
        await this.loadModules();
        return r.data.user;
      } catch (e) {
        if (e instanceof ApiError && [402, 403, 503].includes(e.status)) this.notice.set(e.message);
        if (e instanceof ApiError && e.status === 0) {
          // Offline: keep the saved session, the screens will retry when the internet is back.
          return null;
        }
        await this.api.setToken(null);
        return null;
      }
    })();
    return this.restored;
  }

  /**
   * One login for everyone. The backend has two login endpoints, so we try the school one first
   * (admins, teachers, parents, students) and, if that email is not a school user, the Super Admin one.
   * The server rejects an unknown email for a portal before checking the password, so the extra try is cheap.
   */
  async login(email: string, password: string): Promise<User> {
    const body = { email: email.trim(), password };
    const memo = `portal:${body.email.toLowerCase()}`;
    // Try the portal this email used last time first (saves a round trip for the Super Admin).
    const first = (await Preferences.get({ key: memo })).value === 'super-admin' ? '/auth/super-admin/login' : '/auth/school/login';
    const second = first === '/auth/school/login' ? '/auth/super-admin/login' : '/auth/school/login';
    let r: any;
    try {
      r = await this.api.post(first, body);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 503)) throw e;
      try {
        r = await this.api.post(second, body); // 401 here means wrong email or password
      } catch (e2) {
        // During maintenance a school user gets the maintenance message, not "invalid password".
        if (e.status === 503 && e2 instanceof ApiError && e2.status === 401) throw e;
        throw e2;
      }
    }
    this.notice.set('');
    if (!r.data?.token) throw new Error('Server did not return a mobile token. Update the backend.');
    await Preferences.set({ key: memo, value: r.data.user.role === 'SUPER_ADMIN' ? 'super-admin' : 'school' });
    await this.api.setToken(r.data.token);
    this.user.set(r.data.user);
    this.restored = Promise.resolve(r.data.user);
    await this.loadModules();
    return r.data.user;
  }

  async loadModules(): Promise<void> {
    const u = this.user();
    if (!u || u.role === 'SUPER_ADMIN') {
      this.permissions.set(null);
      return this.modules.set(new Set());
    }
    try {
      const r = await this.api.get('/school/tenant');
      this.modules.set(new Set(r.data.modules || []));
      this.permissions.set(r.data.permissions || null);
      this.planEnds.set(r.data.endDate || null);
    } catch {
      this.modules.set(new Set());
      this.permissions.set(null);
    }
  }

  async logout(): Promise<void> {
    try {
      await this.api.post('/auth/logout');
    } catch {
      /* ignore: we sign out locally anyway */
    }
    await this.clear(true);
  }

  private async clear(redirect: boolean) {
    await this.api.setToken(null);
    this.user.set(null);
    this.modules.set(new Set());
    this.permissions.set(null);
    this.restored = Promise.resolve(null);
    // navigateRoot throws away every open screen, so the next person who signs in on this phone
    // never sees a page left over from the previous login (e.g. a parent's Home for a School Admin).
    if (redirect) await this.nav.navigateRoot('/login', { animated: false });
  }

  /** Called by the API layer when the school is switched off while the app is open. */
  async blocked(message: string) {
    this.notice.set(message);
    await this.clear(true);
  }

  /** Keeps the signed-in name/email up to date after "Edit profile". */
  patchUser(p: Partial<User>) {
    const u = this.user();
    if (u) this.user.set({ ...u, ...p });
  }

  homeUrl(): string {
    return this.isSuperAdmin() ? '/admin' : '/home';
  }
}
