import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { IonIcon, MenuController, NavController } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { AiService } from '../../core/ai.service';
import { UiService } from '../../core/ui.service';
import { can, findModule } from '../../core/modules';

interface Tab { label: string; url?: string; icon: string; on: string; action?: 'add' | 'more'; mid?: boolean; match?: string; }

/**
 * Screens that are "top level" get the bottom menu; detail pages, forms and games don't
 * (they have a back button instead).
 */
export function showTabs(url: string, loggedIn: boolean): boolean {
  if (!loggedIn) return false;
  const p = url.split('?')[0].replace(/\/$/, '') || '/';
  if (p === '/login') return false;
  if (/^\/m\/[^/]+\/.+/.test(p)) return false; // record details / new / edit
  if (/\/new$/.test(p) || /^\/admin\/plans\/.+/.test(p)) return false;
  if (/^\/learn\/.+/.test(p)) return false; // games are full screen
  return true;
}

/** One bottom menu for every role. The middle button is the main action for that role. */
@Component({
  selector: 'app-tab-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonIcon],
  template: `
    <nav class="bar" aria-label="Main">
      @for (t of tabs(); track t.label) {
        @if (t.action) {
          <button type="button" [class.mid]="t.mid" (click)="act(t.action)" [attr.aria-label]="t.label">
            @if (t.mid) { <span class="orb"><ion-icon [name]="t.icon" /></span> } @else { <ion-icon [name]="t.icon" /> }
            <span>{{ t.label }}</span>
          </button>
        } @else {
          <a [routerLink]="t.url" [class.on]="is(t)" [class.mid]="t.mid" [class.ai]="t.mid && t.url === '/ai'" [attr.aria-current]="is(t) ? 'page' : null">
            @if (t.mid) { <span class="orb"><ion-icon [name]="t.icon" /></span> } @else { <ion-icon [name]="is(t) ? t.on : t.icon" /> }
            <span>{{ t.label }}</span>
          </a>
        }
      }
    </nav>
  `,
  styles: `
    :host { display: block; position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; }
    .bar { display: flex; align-items: flex-end; justify-content: space-around; gap: 2px; height: calc(64px + env(safe-area-inset-bottom));
      padding: 8px 6px calc(8px + env(safe-area-inset-bottom)); background: rgba(255, 255, 255, 0.96); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
      border-top: 1px solid rgba(15, 23, 42, 0.06); box-shadow: 0 -8px 24px rgba(15, 23, 42, 0.06); }
    a, button { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 3px; text-decoration: none; color: #94a3b8;
      font: inherit; font-size: 11px; font-weight: 650; padding: 4px 0; position: relative; background: none; border: 0; cursor: pointer; }
    a span, button span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
    ion-icon { font-size: 23px; }
    a.on { color: var(--tq-blue); }
    a.on:not(.mid)::after { content: ''; position: absolute; top: -8px; width: 22px; height: 3px; border-radius: 0 0 4px 4px; background: var(--tq-blue); }
    .mid { margin-top: -28px; color: var(--tq-text); }
    .orb { width: 56px; height: 56px; border-radius: 19px; display: grid; place-items: center; color: #fff; font-size: 27px; border: 3px solid #fff;
      background: linear-gradient(135deg, #0b2a8a 0%, #1447e6 55%, #1ea7ff 100%); box-shadow: 0 10px 22px rgba(20, 71, 230, 0.35); transition: transform 0.15s; }
    .mid:active .orb { transform: scale(0.93); }
    .ai .orb { background: linear-gradient(135deg, #7c3aed 0%, #1447e6 55%, #1ea7ff 100%); box-shadow: 0 10px 24px rgba(91, 33, 182, 0.35); animation: glow 3s ease-in-out infinite; }
    @keyframes glow { 0%, 100% { box-shadow: 0 10px 24px rgba(91, 33, 182, 0.35); } 50% { box-shadow: 0 10px 30px rgba(30, 167, 255, 0.55); } }
  `,
})
export class TabBarComponent {
  private auth = inject(AuthService);
  private ai = inject(AiService);
  private ui = inject(UiService);
  private nav = inject(NavController);
  private menu = inject(MenuController);
  private router = inject(Router);
  private url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  private path = computed(() => this.url().split('?')[0]);

  private mod(key: string) {
    const m = findModule(key);
    const u = this.auth.user();
    return !!m && this.auth.modules().has(m.moduleKey) && can(u?.role, this.auth.permissions(), m, 'view');
  }

  /** Main screens per role; a tab whose module is not in the plan is skipped. */
  protected tabs = computed<Tab[]>(() => {
    const role = this.auth.user()?.role;
    const mods = this.auth.modules();
    const more: Tab = { label: 'More', icon: 'grid-outline', on: 'grid', action: 'more' };
    const home: Tab = { label: 'Home', url: '/home', icon: 'home-outline', on: 'home' };
    const att = mods.has('STUDENT_ATTENDANCE') ? ({ label: 'Attendance', url: '/attendance', icon: 'checkmark-done-outline', on: 'checkmark-done' } as Tab) : null;
    const add: Tab = { label: 'Add', icon: 'add', on: 'add', action: 'add', mid: true };
    const m = (key: string, label: string, icon: string, on: string): Tab | null => (this.mod(key) ? { label, url: `/m/${key}`, icon, on, match: `/m/${key}` } : null);
    let list: (Tab | null)[];
    if (role === 'SUPER_ADMIN') {
      list = [{ label: 'Dashboard', url: '/admin', icon: 'speedometer-outline', on: 'speedometer' }, { label: 'Schools', url: '/admin/schools', icon: 'business-outline', on: 'business', match: '/admin/schools' },
        add, { label: 'Plans', url: '/admin/subscriptions', icon: 'card-outline', on: 'card', match: '/admin/subscriptions' }, more];
    } else if (role === 'SCHOOL_ADMIN') {
      list = [home, m('students', 'Students', 'people-outline', 'people') || att, add, m('fee-invoices', 'Fees', 'wallet-outline', 'wallet') || m('notifications', 'Notices', 'notifications-outline', 'notifications'), more];
    } else if (role === 'TEACHER') {
      list = [home, att || m('students', 'Students', 'people-outline', 'people'), add, m('homework', 'Homework', 'book-outline', 'book') || m('notifications', 'Notices', 'notifications-outline', 'notifications'), more];
    } else {
      // parents & students
      list = [home, { label: 'Learn', url: '/learn', icon: 'game-controller-outline', on: 'game-controller' },
        this.ai.enabled() ? { label: 'Ask Qivi', url: '/ai', icon: 'sparkles', on: 'sparkles', mid: true } : null,
        m('notifications', 'Notices', 'notifications-outline', 'notifications'), { label: 'Me', url: '/profile', icon: 'person-circle-outline', on: 'person-circle' }];
    }
    return list.filter((t): t is Tab => !!t);
  });

  protected is(t: Tab) {
    const u = this.path();
    if (t.match) return u === t.match || u.startsWith(t.match + '/');
    return u === t.url;
  }

  async act(a: 'add' | 'more') {
    if (a === 'more') return this.menu.open();
    const role = this.auth.user()?.role;
    type Opt = { text: string; value: string };
    const opts: Opt[] = [];
    if (role === 'SUPER_ADMIN') {
      opts.push({ text: 'New school', value: '/admin/schools/new' }, { text: 'New subscription plan', value: '/admin/plans/new' }, { text: 'New admin user', value: '/admin/users?add=1' });
    } else {
      const u = this.auth.user();
      const mk = (key: string, text: string) => {
        const m = findModule(key);
        if (m && !m.noCreate && this.auth.modules().has(m.moduleKey) && can(u?.role, this.auth.permissions(), m, 'create')) opts.push({ text, value: `/m/${key}/new` });
      };
      if (this.auth.modules().has('STUDENT_ATTENDANCE')) opts.push({ text: 'Mark attendance', value: '/attendance' });
      mk('notifications', 'Announcement');
      mk('homework', 'Homework');
      mk('daily-activities', 'Daily activity');
      mk('students', 'Student');
      mk('fee-invoices', 'Fee invoice');
      mk('events', 'Event');
      mk('leaves', 'Leave request');
      if (role === 'SCHOOL_ADMIN') opts.push({ text: 'New login (teacher / parent / student)', value: '/users/new' });
    }
    if (!opts.length) return this.ui.toast('Nothing to add for your role.', 'medium');
    const go = await this.ui.choose('Add new', opts);
    if (go) this.nav.navigateForward(go);
  }
}
