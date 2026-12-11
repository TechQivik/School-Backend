import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  IonApp, IonContent, IonFooter, IonIcon, IonItem, IonLabel, IonList, IonMenu, IonMenuToggle, IonRouterOutlet, IonSplitPane,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import * as icons from './icons';
import { AuthService } from './core/auth.service';
import { visibleModules } from './core/modules';
import { adminLinks } from './pages/school/admin-links';
import { TabBarComponent, showTabs } from './pages/shared/tab-bar.component';
import { NavigationEnd, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { initials, roleLabel, tint } from './core/format';
import { APP_NAME, APP_VERSION, COMPANY } from './core/config';

interface Link { title: string; url: string; icon: string; }

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonApp, IonSplitPane, IonMenu, IonContent, IonFooter, IonList, IonMenuToggle, IonItem, IonIcon, IonLabel, IonRouterOutlet, RouterLink, RouterLinkActive, TabBarComponent],
  template: `
    <ion-app>
      <ion-split-pane contentId="main" when="lg">
        <ion-menu contentId="main" type="overlay" [disabled]="!auth.user()" (ionWillOpen)="menuOpen.set(true)" (ionWillClose)="menuOpen.set(false)">
          <ion-content>
            <div class="brand">
              <span class="badge"><img src="brand/logo-tq.png" alt="" /></span>
              <div>
                <div class="app">{{ appName }}</div>
                <div class="by">by {{ company }}</div>
              </div>
            </div>

            <div class="me">
              <div class="avatar">{{ userInitials() }}</div>
              <div class="who">
                <div class="name">{{ auth.user()?.name }}</div>
                <div class="role">{{ role() }}</div>
              </div>
            </div>

            <div class="section">Menu</div>
            <ion-list lines="none">
              @for (p of main(); track p.url) {
                <ion-menu-toggle [autoHide]="false">
                  <ion-item class="nav" [routerLink]="p.url" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" detail="false" button>
                    <span slot="start" class="ico" [style.background]="tone(p.title).bg" [style.color]="tone(p.title).fg"><ion-icon [name]="p.icon" /></span>
                    <ion-label>{{ p.title }}</ion-label>
                  </ion-item>
                </ion-menu-toggle>
              }
            </ion-list>

            @if (modules().length) {
              <div class="section">Modules</div>
              <ion-list lines="none">
                @for (p of modules(); track p.url) {
                  <ion-menu-toggle [autoHide]="false">
                    <ion-item class="nav" [routerLink]="p.url" routerLinkActive="active" detail="false" button>
                      <span slot="start" class="ico" [style.background]="tone(p.title).bg" [style.color]="tone(p.title).fg"><ion-icon [name]="p.icon" /></span>
                      <ion-label>{{ p.title }}</ion-label>
                    </ion-item>
                  </ion-menu-toggle>
                }
              </ion-list>
            }

            <div class="section">Account</div>
            <ion-list lines="none">
              <ion-menu-toggle [autoHide]="false">
                <ion-item class="nav" routerLink="/profile" routerLinkActive="active" detail="false" button>
                  <ion-icon slot="start" name="person-circle-outline" />
                  <ion-label>My profile</ion-label>
                </ion-item>
                <ion-item class="nav logout" button detail="false" (click)="auth.logout()">
                  <ion-icon slot="start" name="log-out-outline" />
                  <ion-label>Sign out</ion-label>
                </ion-item>
              </ion-menu-toggle>
            </ion-list>
          </ion-content>
          <ion-footer class="ion-no-border">
            <div class="foot">Powered by <b>{{ company }}</b> · v{{ version }}</div>
          </ion-footer>
        </ion-menu>
        <ion-router-outlet id="main" [class.with-tabs]="tabsOn()" />
      </ion-split-pane>
      @if (tabsOn()) { <app-tab-bar class="tabs" [class.hide]="menuOpen()" /> }
    </ion-app>
  `,
  styles: `
    ion-menu ion-content { --background: #fff; }
    .brand { display: flex; align-items: center; gap: 12px; padding: calc(20px + env(safe-area-inset-top)) 18px 16px; }
    .brand .badge { width: 54px; height: 54px; flex: 0 0 54px; border-radius: 16px; display: grid; place-items: center;
      background: radial-gradient(circle at 50% 40%, #fff 0%, #eaf1ff 100%); box-shadow: 0 6px 16px rgba(20, 71, 230, 0.16), inset 0 0 0 1px #e3eaf8; }
    .brand img { width: 44px; height: auto; }
    .app { font-weight: 750; font-size: 16px; letter-spacing: -0.3px; color: var(--tq-text); }
    .by { font-size: 12px; color: var(--tq-muted); margin-top: 2px; }
    .me { margin: 4px 14px 8px; padding: 14px; border-radius: 16px; display: flex; gap: 12px; align-items: center;
      background: var(--tq-gradient); color: #fff; box-shadow: 0 8px 20px rgba(20, 71, 230, 0.25); }
    .avatar { width: 44px; height: 44px; flex: 0 0 44px; border-radius: 12px; display: grid; place-items: center;
      background: rgba(255, 255, 255, 0.18); font-weight: 700; border: 1px solid rgba(255, 255, 255, 0.25); }
    .who { min-width: 0; }
    .name { font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .role { font-size: 12px; opacity: 0.85; margin-top: 2px; }
    .section { padding: 18px 22px 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; color: #94a3b8; }
    ion-item.nav { --border-radius: 12px; --padding-start: 12px; --min-height: 44px; margin: 1px 10px; font-size: 15px; font-weight: 500; --color: #334155; }
    ion-item.nav > ion-icon { color: #64748b; margin-inline-end: 14px; font-size: 21px; }
    ion-item.nav .ico { width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; margin-inline-end: 12px; font-size: 17px; transition: transform 0.15s; }
    ion-item.nav.active .ico { box-shadow: 0 0 0 2px #fff, 0 0 0 4px currentColor; }
    ion-item.nav.active { --background: #eef3ff; --color: var(--tq-blue); font-weight: 650; }
    ion-item.nav.active > ion-icon { color: var(--tq-blue); }
    ion-item.logout { --color: #dc2626; }
    ion-item.logout ion-icon { color: #dc2626; }
    .foot { padding: 12px 18px calc(12px + env(safe-area-inset-bottom)); font-size: 12px; color: #94a3b8; border-top: 1px solid var(--tq-border); background: #fff; }
    .foot b { color: var(--tq-blue); font-weight: 650; }
  `,
})
export class App {
  protected tone = tint;
  protected auth = inject(AuthService);
  private router = inject(Router);
  private url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  /** Bottom menu on the main screens (not on details, forms, games or the login screen). */
  protected menuOpen = signal(false);
  protected tabsOn = computed(() => showTabs(this.url(), !!this.auth.user()));
  protected appName = APP_NAME;
  protected company = COMPANY;
  protected version = APP_VERSION;

  constructor() {
    addIcons(icons);
  }

  protected role = computed(() => roleLabel(this.auth.user()?.role));
  protected userInitials = computed(() => initials(this.auth.user()?.name));

  protected main = computed<Link[]>(() => {
    const u = this.auth.user();
    if (!u) return [];
    if (u.role === 'SUPER_ADMIN') {
      return [
        { title: 'Dashboard', url: '/admin', icon: 'speedometer-outline' },
        { title: 'Schools', url: '/admin/schools', icon: 'business-outline' },
        { title: 'Subscription plans', url: '/admin/plans', icon: 'pricetags-outline' },
        { title: 'Subscriptions', url: '/admin/subscriptions', icon: 'card-outline' },
        { title: 'Admin users', url: '/admin/users', icon: 'people-outline' },
        { title: 'Roles & access', url: '/admin/roles', icon: 'shield-checkmark-outline' },
        { title: 'Teacher access', url: '/admin/teacher-access', icon: 'person-circle-outline' },
        { title: 'Reports', url: '/admin/reports', icon: 'stats-chart-outline' },
        { title: 'Platform settings', url: '/admin/settings', icon: 'settings-outline' },
      ];
    }
    const list: Link[] = [{ title: 'Home', url: '/home', icon: 'home-outline' }];
    if ((u.role === 'SCHOOL_ADMIN' || u.role === 'TEACHER') && this.auth.modules().has('STUDENT_ATTENDANCE')) {
      list.push({ title: 'Attendance', url: '/attendance', icon: 'checkmark-done-outline' });
    }
    if (u.role === 'SCHOOL_ADMIN') list.push({ title: 'User logins', url: '/users', icon: 'key-outline' }, ...adminLinks(this.auth.modules()));
    return list;
  });

  protected modules = computed<Link[]>(() => {
    const u = this.auth.user();
    if (!u || u.role === 'SUPER_ADMIN') return [];
    return visibleModules(u.role, this.auth.modules(), this.auth.permissions()).map((m) => ({ title: m.title, url: `/m/${m.key}`, icon: m.icon }));
  });
}
