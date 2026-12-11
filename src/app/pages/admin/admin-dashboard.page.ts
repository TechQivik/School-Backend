import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonRefresher, IonRefresherContent, IonSkeletonText, IonTitle, IonToolbar,
} from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { chipClass, greeting, initials, tint, todayLabel } from '../../core/format';
import { formatValue } from '../../core/modules';

const inr = (n: number) => '₹' + Math.round(n || 0).toLocaleString('en-IN');

/** Super Admin dashboard: live platform numbers from GET /admin/dashboard. */
@Component({
  selector: 'app-admin-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonRefresher, IonRefresherContent, IonIcon, IonSkeletonText],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>Dashboard</ion-title>
        <ion-buttons slot="end"><a class="me" routerLink="/profile" aria-label="My profile">{{ userInitials() }}</a></ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        <section class="tq-hero">
          <div class="date">{{ today }}</div>
          <h2>{{ hello }}, {{ name }}</h2>
          <span class="role">Super Admin · Platform owner</span>
        </section>

        <div class="stats">
          @for (s of cards(); track s.label) {
            <a class="stat tq-card" [routerLink]="s.url">
              <div class="sico" [style.background]="s.bg" [style.color]="s.fg"><ion-icon [name]="s.icon" /></div>
              <div class="val">@if (d()) { {{ s.value }} } @else { <ion-skeleton-text animated style="width: 40px; height: 24px" /> }</div>
              <div class="lbl">{{ s.label }}</div>
              @if (s.change !== null && s.change !== undefined) {
                <div class="chg" [class.up]="s.change >= 0" [class.down]="s.change < 0">
                  <ion-icon [name]="s.change >= 0 ? 'trending-up-outline' : 'trending-down-outline'" /> {{ s.change > 0 ? '+' : '' }}{{ s.change }}% this month
                </div>
              }
            </a>
          }
        </div>

        @if (d(); as d) {
          <div class="tq-section-title">Revenue</div>
          <div class="tq-card box">
            <div class="rev"><div><small>This month</small><b>{{ inr(d.revenue.thisMonth) }}</b></div><div><small>Last 12 months</small><b>{{ inr(d.revenue.total) }}</b></div>
              <div><small>Renewal rate</small><b>{{ d.renewalRate === null ? '—' : d.renewalRate + '%' }}</b></div></div>
            <div class="chart" aria-label="Revenue by month">
              @for (m of d.revenue.byMonth; track m.month) {
                <div class="col"><span class="cv" [style.height.%]="maxRev() ? (m.value / maxRev()) * 100 : 0"></span><small>{{ mon(m.month) }}</small></div>
              }
            </div>
          </div>

          <div class="tq-section-title">Schools by status</div>
          <div class="tq-card box status">
            <div><span class="dot a"></span>Active <b>{{ d.schoolsByStatus.ACTIVE }}</b></div>
            <div><span class="dot p"></span>Pending <b>{{ d.schoolsByStatus.PENDING }}</b></div>
            <div><span class="dot s"></span>Suspended <b>{{ d.schoolsByStatus.SUSPENDED }}</b></div>
          </div>

          @if (d.plans.items.length) {
            <div class="tq-section-title">Plans in use</div>
            <div class="tq-card box">
              @for (p of d.plans.items; track p.plan) {
                <div class="pl"><span>{{ p.plan }}</span><b>{{ p.schools }} · {{ p.percent }}%</b></div>
                <div class="bar"><span [style.width.%]="p.percent"></span></div>
              }
            </div>
          }

          @if (d.expiringSoon.length) {
            <div class="tq-section-title">Expiring in 30 days <a routerLink="/admin/subscriptions" class="all">Manage</a></div>
            <div class="tq-card list">
              @for (x of d.expiringSoon; track x.id) {
                <div class="item"><div class="tq-avatar" style="background:#fff5e0;color:#b45309"><ion-icon name="time-outline" /></div>
                  <div class="grow"><div class="t">{{ x.school }}</div><div class="st">{{ x.plan }} · ends {{ fmt(x.endDate) }}</div></div><b class="amt">{{ inr(x.amount) }}</b></div>
              }
            </div>
          }

          <div class="tq-section-title">Recent schools <a routerLink="/admin/schools" class="all">View all</a></div>
          <div class="tq-card list">
            @for (s of d.recentSchools; track s.id) {
              <div class="item">
                <div class="tq-avatar" [style.background]="tone(s.name).bg" [style.color]="tone(s.name).fg">{{ ini(s.name) }}</div>
                <div class="grow">
                  <div class="t">{{ s.name }}</div>
                  <div class="st">{{ s.code }}{{ s.city ? ' · ' + s.city : '' }} · {{ s.plan || 'No plan' }} · {{ s.students }} students</div>
                </div>
                <span [class]="'tq-chip ' + chip(s.status)">{{ s.status }}</span>
              </div>
            } @empty {
              <div class="none">No schools yet.</div>
            }
          </div>

          @if (d.activity.length) {
            <div class="tq-section-title">Activity</div>
            <div class="tq-card list">
              @for (a of d.activity; track $index) {
                <div class="item"><div class="tq-avatar" [style.background]="actTone(a.type).bg" [style.color]="actTone(a.type).fg"><ion-icon [name]="actTone(a.type).icon" /></div>
                  <div class="grow"><div class="t">{{ a.title }}</div><div class="st">{{ a.detail }} · {{ fmt(a.at) }}</div></div></div>
              }
            </div>
          }
        } @else if (err()) {
          <div class="tq-card box">{{ err() }}</div>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .me { width: 34px; height: 34px; margin-right: 10px; border-radius: 10px; display: grid; place-items: center; font-size: 13px; font-weight: 700;
      color: #fff; text-decoration: none; background: rgba(255, 255, 255, 0.18); border: 1px solid rgba(255, 255, 255, 0.3); }
    .date { font-size: 13px; opacity: 0.85; }
    .tq-hero h2 { margin: 6px 0 12px; font-size: 24px; font-weight: 750; letter-spacing: -0.5px; }
    .role { display: inline-block; padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 650; background: rgba(255, 255, 255, 0.18); }
    .stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
    .stat { padding: 14px; text-decoration: none; color: var(--tq-text); }
    .sico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; font-size: 20px; margin-bottom: 10px; }
    .val { font-size: 22px; font-weight: 800; letter-spacing: -0.5px; min-height: 28px; }
    .lbl { font-size: 13px; color: var(--tq-muted); font-weight: 600; }
    .chg { display: flex; align-items: center; gap: 4px; margin-top: 4px; font-size: 11.5px; font-weight: 700; }
    .chg.up { color: #15803d; } .chg.down { color: #dc2626; }
    .all { font-size: 13px; text-transform: none; letter-spacing: 0; color: var(--tq-blue); text-decoration: none; font-weight: 600; }
    .box { padding: 14px; }
    .rev { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .rev small, .status small { display: block; font-size: 12px; color: var(--tq-muted); }
    .rev b { font-size: 16px; }
    .chart { display: flex; align-items: flex-end; gap: 5px; height: 100px; margin-top: 14px; }
    .col { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px; }
    .cv { width: 100%; min-height: 3px; border-radius: 5px 5px 2px 2px; background: linear-gradient(180deg, #1ea7ff, #1447e6); }
    .col small { font-size: 9.5px; color: var(--tq-muted); }
    .status { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; font-size: 13px; }
    .status b { display: block; font-size: 20px; margin-top: 2px; }
    .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
    .dot.a { background: #22c55e; } .dot.p { background: #f59e0b; } .dot.s { background: #ef4444; }
    .pl { display: flex; justify-content: space-between; font-size: 13.5px; margin-top: 8px; }
    .pl:first-child { margin-top: 0; }
    .bar { height: 8px; border-radius: 99px; background: #eef2f7; margin-top: 5px; overflow: hidden; }
    .bar span { display: block; height: 100%; border-radius: 99px; background: linear-gradient(90deg, #a78bfa, #7c3aed); }
    .list { overflow: hidden; }
    .item { display: flex; align-items: center; gap: 12px; padding: 12px 14px; }
    .item + .item { border-top: 1px solid var(--tq-border); }
    .grow { flex: 1; min-width: 0; }
    .t { font-weight: 650; font-size: 15px; }
    .st { font-size: 12.5px; color: var(--tq-muted); margin-top: 2px; }
    .amt { font-size: 14px; }
    .none { padding: 18px; text-align: center; color: var(--tq-muted); font-size: 14px; }
  `,
})
export class AdminDashboardPage {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  protected today = todayLabel();
  protected hello = greeting();
  protected name = (this.auth.user()?.name || '').split(' ')[0];
  protected userInitials = computed(() => initials(this.auth.user()?.name));
  protected ini = initials;
  protected tone = tint;
  protected chip = chipClass;
  protected fmt = formatValue;
  protected inr = inr;
  protected mon = (k: string) => new Date(k + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'narrow' });
  protected d = signal<any>(null);
  protected err = signal('');
  protected maxRev = computed(() => Math.max(0, ...((this.d()?.revenue?.byMonth || []) as any[]).map((m) => m.value)));

  protected cards = computed(() => {
    const t = this.d()?.totals;
    return [
      { label: 'Schools', value: t?.schools.value ?? 0, change: t?.schools.change, icon: 'business-outline', url: '/admin/schools', bg: '#e8efff', fg: '#1447e6' },
      { label: 'Active subscriptions', value: t?.activeSubscriptions.value ?? 0, change: t?.activeSubscriptions.change, icon: 'card-outline', url: '/admin/subscriptions', bg: '#e8f8ee', fg: '#15803d' },
      { label: 'Monthly revenue', value: inr(t?.mrr.value ?? 0), change: t?.mrr.change, icon: 'wallet-outline', url: '/admin/reports', bg: '#fff5e0', fg: '#b45309' },
      { label: 'Students', value: (t?.students.value ?? 0).toLocaleString('en-IN'), change: t?.students.change, icon: 'people-outline', url: '/admin/reports', bg: '#f3ecff', fg: '#7c3aed' },
    ];
  });

  protected actTone(type: string) {
    if (type === 'SCHOOL_CREATED') return { icon: 'business-outline', bg: '#e8efff', fg: '#1447e6' };
    if (type === 'SUBSCRIPTION_CANCELLED') return { icon: 'ban-outline', bg: '#fdecec', fg: '#dc2626' };
    if (type === 'SUBSCRIPTION_EXPIRED') return { icon: 'time-outline', bg: '#fff5e0', fg: '#b45309' };
    return { icon: 'card-outline', bg: '#e8f8ee', fg: '#15803d' };
  }

  ionViewWillEnter() {
    this.load();
  }

  async load() {
    const cached = this.api.peek('/admin/dashboard');
    if (cached) this.d.set(cached.data);
    try {
      this.d.set((await this.api.get('/admin/dashboard')).data);
      this.err.set('');
    } catch (e: any) {
      if (!this.d()) this.err.set(e.message);
    }
  }

  async refresh(ev: CustomEvent) {
    await this.load();
    (ev.target as HTMLIonRefresherElement).complete();
  }
}
