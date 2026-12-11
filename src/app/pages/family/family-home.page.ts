import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonIcon, IonRefresher, IonRefresherContent, IonSkeletonText, IonSpinner } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AiService } from '../../core/ai.service';
import { FamilyService } from '../../core/family.service';
import { greeting, initials, tint, todayLabel } from '../../core/format';
import { formatValue } from '../../core/modules';

interface Glance { label: string; value: string; sub: string; icon: string; bg: string; fg: string; url: string; }

/** Home for parents and students: child card, AI daily brief, today at a glance, quick actions and notices. */
@Component({
  selector: 'app-family-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonContent, IonIcon, IonRefresher, IonRefresherContent, IonSkeletonText, IonSpinner],
  template: `
    <ion-content [fullscreen]="true">
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>

      <header class="fx-head">
        <span class="blob b1"></span><span class="blob b2"></span>
        <div class="top">
          <div>
            <div class="date">{{ today }}</div>
            <h1>{{ hello }}, {{ firstName() }} <span class="wave">👋</span></h1>
          </div>
          <div class="acts">
            <button class="lang" (click)="toggleLang()" [attr.aria-label]="'Language: ' + (ai.lang() === 'ta' ? 'Tamil' : 'English')">{{ ai.lang() === 'ta' ? 'தமிழ்' : 'EN' }}</button>
            <a class="me" routerLink="/profile" aria-label="My profile">{{ myInitials() }}</a>
          </div>
        </div>
        @if (family.children().length > 1) {
          <div class="kids fx-scroll">
            @for (c of family.children(); track c._id) {
              <button class="kid" [class.on]="c._id === child()?._id" (click)="pick(c._id)">
                <span class="kav" [style.background]="tone(c.name).bg" [style.color]="tone(c.name).fg">{{ ini(c.name) }}</span>{{ first(c.name) }}
              </button>
            }
          </div>
        }
      </header>

      <div class="fx-page">
        <!-- child card -->
        <section class="fx-card child fx-lift fx-up">
          @if (!family.loaded()) {
            <ion-skeleton-text animated style="width: 70%; height: 20px" />
          } @else if (child(); as c) {
            <div class="cav" [style.background]="tone(c.name).bg" [style.color]="tone(c.name).fg">{{ ini(c.name) }}</div>
            <div class="cinfo">
              <div class="cname">{{ c.name }}</div>
              <div class="cmeta">{{ c.className || 'Class not set' }}{{ c.rollNo ? ' · Roll ' + c.rollNo : '' }}</div>
            </div>
            <span class="badge">{{ isStudent() ? 'Student' : 'My child' }}</span>
          } @else {
            <div class="unlinked"><ion-icon name="link-outline" /><div><b>Not linked yet</b><br />Ask the school office to link your login to your child to see homework, fees and more.</div></div>
          }
        </section>

        <!-- AI daily brief -->
        @if (ai.enabled() && child()) {
          <section class="brief fx-up d1">
            <div class="bhead">
              <div class="bicon"><ion-icon name="sparkles" /></div>
              <div class="btitle"><b>Today’s brief</b><span>by Qivi AI</span></div>
              <button class="ghost" (click)="loadBrief(true)" [disabled]="briefBusy()" aria-label="Refresh brief"><ion-icon name="refresh-outline" /></button>
            </div>
            @if (briefBusy() && !brief()) {
              <div class="bload"><ion-spinner name="dots" /> Preparing {{ first(child()!.name) }}’s day…</div>
            } @else if (briefErr()) {
              <div class="berr">{{ briefErr() }}</div>
            } @else {
              <div class="btext">{{ brief() }}</div>
            }
            <div class="bfoot">
              <a routerLink="/ai" class="bcta">Ask Qivi a question <ion-icon name="arrow-forward-outline" /></a>
            </div>
          </section>
        }

        <!-- at a glance -->
        @if (glance().length) {
          <div class="fx-title">At a glance</div>
          <div class="glance">
            @for (g of glance(); track g.label; let i = $index) {
              <a class="gl fx-card fx-up" [class]="'gl fx-card fx-up d' + (i + 1)" [routerLink]="g.url">
                <div class="gico" [style.background]="g.bg" [style.color]="g.fg"><ion-icon [name]="g.icon" /></div>
                <div class="gval">{{ g.value }}</div>
                <div class="glab">{{ g.label }}</div>
                <div class="gsub">{{ g.sub }}</div>
              </a>
            }
          </div>
        }

        <!-- quick actions -->
        <div class="fx-title">Quick actions</div>
        <div class="quick fx-up d2">
          @for (q of quick(); track q.label) {
            <a class="q" [routerLink]="q.url">
              <span class="qi" [style.background]="q.bg"><ion-icon [name]="q.icon" /></span>
              <span>{{ q.label }}</span>
            </a>
          }
        </div>

        <!-- learn banner -->
        <a class="learn fx-up d3" routerLink="/learn">
          <div>
            <b>Play &amp; learn</b>
            <span>Quizzes, word puzzles and maths sprints – earn points every day!</span>
          </div>
          <div class="lgo">🎮</div>
        </a>

        <!-- notices -->
        @if (notices().length) {
          <div class="fx-title">Latest notices <a routerLink="/m/notifications"><small>See all</small></a></div>
          <div class="fx-card list fx-up d4">
            @for (n of notices(); track n._id) {
              <a class="note" [routerLink]="['/m/notifications', n._id]">
                <span class="nd"><ion-icon name="megaphone-outline" /></span>
                <span class="nt"><b>{{ n.title }}</b><small>{{ n.body || '' }}</small></span>
                <span class="nwhen">{{ fmt(n.createdAt) }}</span>
              </a>
            }
          </div>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .date { font-size: 13px; opacity: 0.8; }
    h1 { margin: 4px 0 0; font-size: 25px; font-weight: 800; letter-spacing: -0.6px; }
    .wave { display: inline-block; animation: wave 2.4s ease-in-out 1; transform-origin: 70% 70%; }
    @keyframes wave { 10%, 30% { transform: rotate(14deg); } 20% { transform: rotate(-8deg); } 40%, 100% { transform: none; } }
    .acts { display: flex; gap: 8px; }
    .lang, .me { height: 38px; min-width: 38px; padding: 0 10px; border-radius: 12px; display: grid; place-items: center; font-size: 13px; font-weight: 700; color: #fff;
      background: rgba(255, 255, 255, 0.16); border: 1px solid rgba(255, 255, 255, 0.25); text-decoration: none; }
    .kids { margin-top: 16px; }
    .kid { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px 6px 6px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.25);
      background: rgba(255, 255, 255, 0.12); color: #fff; font: inherit; font-weight: 600; font-size: 14px; }
    .kid.on { background: #fff; color: var(--tq-navy); }
    .kav { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; font-weight: 800; }
    .child { display: flex; align-items: center; gap: 14px; padding: 16px; }
    .cav { width: 54px; height: 54px; flex: 0 0 54px; border-radius: 18px; display: grid; place-items: center; font-weight: 800; font-size: 18px; }
    .cinfo { flex: 1; min-width: 0; }
    .cname { font-weight: 750; font-size: 17px; letter-spacing: -0.3px; }
    .cmeta { font-size: 13px; color: var(--tq-muted); margin-top: 2px; }
    .badge { padding: 6px 10px; border-radius: 10px; background: #e8f8ee; color: #15803d; font-size: 12px; font-weight: 700; }
    .unlinked { display: flex; gap: 12px; font-size: 13.5px; color: #92400e; line-height: 1.45; }
    .unlinked ion-icon { font-size: 22px; flex: 0 0 22px; color: #d97706; }

    .brief { margin-top: 16px; padding: 16px; border-radius: 22px; position: relative; color: #fff; overflow: hidden;
      background: radial-gradient(120% 140% at 0% 0%, rgba(30, 167, 255, 0.35) 0%, rgba(30, 167, 255, 0) 50%), linear-gradient(135deg, #3b1d8f 0%, #4f2bd8 45%, #1447e6 100%);
      box-shadow: 0 14px 30px rgba(79, 43, 216, 0.3); }
    .brief::after { content: ''; position: absolute; right: -40px; top: -40px; width: 140px; height: 140px; border-radius: 50%; background: rgba(255, 255, 255, 0.08); }
    .bhead { display: flex; align-items: center; gap: 10px; position: relative; z-index: 1; }
    .bicon { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; background: rgba(255, 255, 255, 0.18); font-size: 20px; }
    .btitle { flex: 1; display: flex; flex-direction: column; }
    .btitle span { font-size: 12px; opacity: 0.8; }
    .ghost { width: 36px; height: 36px; border-radius: 11px; border: 0; color: #fff; background: rgba(255, 255, 255, 0.14); font-size: 18px; display: grid; place-items: center; }
    .btext { margin-top: 12px; white-space: pre-line; font-size: 14.5px; line-height: 1.55; position: relative; z-index: 1; }
    .bload, .berr { margin-top: 12px; font-size: 14px; opacity: 0.9; display: flex; align-items: center; gap: 8px; }
    .bfoot { margin-top: 12px; position: relative; z-index: 1; }
    .bcta { display: inline-flex; align-items: center; gap: 6px; padding: 9px 14px; border-radius: 12px; background: #fff; color: #4f2bd8; font-weight: 700; font-size: 13.5px; text-decoration: none; }

    .glance { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
    .gl { padding: 14px; text-decoration: none; color: var(--tq-text); }
    .gico { width: 40px; height: 40px; border-radius: 13px; display: grid; place-items: center; font-size: 21px; margin-bottom: 10px; }
    .gval { font-size: 22px; font-weight: 800; letter-spacing: -0.6px; }
    .glab { font-size: 13px; font-weight: 650; margin-top: 2px; }
    .gsub { font-size: 12px; color: var(--tq-muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .quick { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
    .q { display: flex; flex-direction: column; align-items: center; gap: 7px; text-decoration: none; color: #334155; font-size: 12px; font-weight: 600; text-align: center; line-height: 1.2; }
    .qi { width: 56px; height: 56px; border-radius: 19px; display: grid; place-items: center; color: #fff; font-size: 25px; box-shadow: 0 8px 18px rgba(15, 23, 42, 0.12); }
    .q:active .qi { transform: scale(0.94); }

    .learn { margin-top: 20px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 18px; border-radius: 22px; text-decoration: none; color: #fff;
      background: linear-gradient(120deg, #f97316 0%, #ec4899 60%, #8b5cf6 100%); box-shadow: 0 12px 26px rgba(236, 72, 153, 0.28); }
    .learn b { display: block; font-size: 17px; }
    .learn span { font-size: 13px; opacity: 0.92; }
    .lgo { font-size: 40px; }

    .list { overflow: hidden; }
    .note { display: flex; gap: 12px; align-items: center; padding: 14px; text-decoration: none; color: var(--tq-text); }
    .note + .note { border-top: 1px solid var(--tq-border); }
    .nd { width: 38px; height: 38px; flex: 0 0 38px; border-radius: 12px; display: grid; place-items: center; background: #fff5e0; color: #b45309; font-size: 19px; }
    .nt { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .nt b { font-size: 14.5px; }
    .nt small { font-size: 12.5px; color: var(--tq-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nwhen { font-size: 11.5px; color: #94a3b8; white-space: nowrap; }
    .fx-title a { text-decoration: none; }
  `,
})
export class FamilyHomePage {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  protected ai = inject(AiService);
  protected family = inject(FamilyService);
  protected today = todayLabel();
  protected hello = greeting();
  protected ini = initials;
  protected tone = tint;
  protected fmt = formatValue;
  protected first = (n: string) => String(n || '').split(' ')[0];

  protected isStudent = computed(() => this.auth.user()?.role === 'STUDENT');
  protected firstName = computed(() => this.first(this.auth.user()?.name || ''));
  protected myInitials = computed(() => initials(this.auth.user()?.name));
  protected child = computed(() => this.family.selected());
  private mods = computed(() => this.auth.viewable()); // plan + Parent setting from the School Admin

  protected brief = signal('');
  protected briefBusy = signal(false);
  protected briefErr = signal('');
  private homework = signal<any[]>([]);
  private fees = signal<any[]>([]);
  private events = signal<any[]>([]);
  protected notices = signal<any[]>([]);

  protected glance = computed<Glance[]>(() => {
    const c = this.child();
    if (!c) return [];
    const m = this.mods();
    const now = new Date(new Date().toDateString()).getTime();
    const out: Glance[] = [];
    if (m.has('HOMEWORK')) {
      const due = this.homework().filter((h) => String(h.classId) === String(c.classId) && (!h.dueDate || new Date(h.dueDate).getTime() >= now));
      out.push({ label: 'Homework', value: String(due.length), sub: due.length ? `Next: ${due[0].title}` : 'All caught up 🎉', icon: 'book', bg: '#e8efff', fg: '#1447e6', url: '/m/homework' });
    }
    if (m.has('FEES')) {
      const open = this.fees().filter((f) => String(f.studentId) === String(c._id) && f.status !== 'PAID');
      const bal = open.reduce((a, f) => a + Math.max(0, (f.amount || 0) - (f.discount || 0) - (f.paid || 0)), 0);
      out.push({ label: 'Fees due', value: bal ? '₹' + bal.toLocaleString('en-IN') : '₹0', sub: open.length ? `${open.length} invoice${open.length > 1 ? 's' : ''} open` : 'Nothing due ✅', icon: 'wallet', bg: '#fff5e0', fg: '#b45309', url: '/m/fee-invoices' });
    }
    if (m.has('EVENTS')) {
      const up = this.events().filter((e) => e.date && new Date(e.date).getTime() >= now).sort((a, b) => +new Date(a.date) - +new Date(b.date));
      out.push({ label: 'Events', value: String(up.length), sub: up.length ? `${up[0].name} · ${formatValue(up[0].date)}` : 'No upcoming events', icon: 'sparkles', bg: '#f3ecff', fg: '#7c3aed', url: '/m/events' });
    }
    if (m.has('NOTIFICATIONS')) {
      out.push({ label: 'Notices', value: String(this.notices().length), sub: this.notices()[0]?.title || 'No new notices', icon: 'megaphone', bg: '#ffeef3', fg: '#be185d', url: '/m/notifications' });
    }
    return out;
  });

  protected quick = computed(() => {
    const m = this.mods();
    const list: { label: string; icon: string; url: string; bg: string }[] = [];
    if (this.ai.enabled()) {
      list.push({ label: 'Ask Qivi', icon: 'sparkles', url: '/ai', bg: 'linear-gradient(135deg,#7c3aed,#1447e6)' });
      list.push({ label: 'Homework helper', icon: 'bulb', url: '/learn/helper', bg: 'linear-gradient(135deg,#f59e0b,#f97316)' });
    }
    if (m.has('TIMETABLE')) list.push({ label: 'Timetable', icon: 'time', url: '/m/timetable', bg: 'linear-gradient(135deg,#0ea5e9,#1447e6)' });
    if (m.has('LEAVE') && !this.isStudent()) list.push({ label: 'Apply leave', icon: 'calendar-clear', url: '/m/leaves/new', bg: 'linear-gradient(135deg,#14b8a6,#16a34a)' });
    if (m.has('EXAMS')) list.push({ label: 'Exams', icon: 'school', url: '/m/exams', bg: 'linear-gradient(135deg,#ec4899,#be185d)' });
    if (m.has('FEES')) list.push({ label: 'Fees', icon: 'wallet', url: '/m/fee-invoices', bg: 'linear-gradient(135deg,#f97316,#ea580c)' });
    if (m.has('DAILY_ACTIVITIES')) list.push({ label: 'Activities', icon: 'color-palette', url: '/m/daily-activities', bg: 'linear-gradient(135deg,#8b5cf6,#6d28d9)' });
    if (m.has('TRANSPORT')) list.push({ label: 'Transport', icon: 'bus', url: '/m/transport', bg: 'linear-gradient(135deg,#22c55e,#15803d)' });
    return list.slice(0, 8);
  });

  ionViewWillEnter() {
    this.load();
  }

  private async load() {
    const kids = await this.family.load();
    if (!this.family.selectedId() && kids[0]) this.family.select(kids[0]._id);
    const m = this.mods();
    const get = (path: string, key: 'homework' | 'fees' | 'events' | 'notices', query: Record<string, any> = { limit: 50 }) => {
      const cached = this.api.peek(path, query);
      if (cached) this[key].set(cached.data.items);
      return this.api.get(path, query).then((r) => this[key].set(r.data.items)).catch(() => {});
    };
    const jobs: Promise<any>[] = [];
    if (m.has('HOMEWORK')) jobs.push(get('/school/homework', 'homework'));
    if (m.has('FEES')) jobs.push(get('/school/fee-invoices', 'fees'));
    if (m.has('EVENTS')) jobs.push(get('/school/events', 'events'));
    if (m.has('NOTIFICATIONS')) jobs.push(get('/school/notifications', 'notices', { limit: 3 }));
    this.loadBrief(false);
    await Promise.all(jobs);
  }

  async loadBrief(refresh: boolean) {
    const c = this.child();
    if (!this.ai.enabled() || !c) return;
    this.briefBusy.set(true);
    this.briefErr.set('');
    if (refresh) this.brief.set('');
    try {
      this.brief.set(await this.ai.dailySummary(c._id, refresh));
    } catch (e: any) {
      this.briefErr.set(e?.message || 'Qivi could not prepare the brief right now.');
    } finally {
      this.briefBusy.set(false);
    }
  }

  pick(id: string) {
    this.family.select(id);
    this.brief.set('');
    this.loadBrief(false);
  }

  async toggleLang() {
    await this.ai.setLang(this.ai.lang() === 'ta' ? 'en' : 'ta');
    this.brief.set('');
    this.loadBrief(false);
  }

  async refresh(ev: CustomEvent) {
    await this.auth.loadModules();
    await this.family.load(true);
    await Promise.all([this.load(), this.loadBrief(true)]);
    (ev.target as HTMLIonRefresherElement).complete();
  }
}
