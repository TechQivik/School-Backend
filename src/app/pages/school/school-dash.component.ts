import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonIcon } from '@ionic/angular';
import { formatValue } from '../../core/modules';

const inr = (n: number | null | undefined) => '₹' + Math.round(n || 0).toLocaleString('en-IN');

/** School Admin dashboard blocks, built from GET /school/dashboard (each block only when its module is in the plan). */
@Component({
  selector: 'app-school-dash',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonIcon],
  template: `
    @if (d(); as d) {
      <!-- plan (School Admin only) -->
      @if (admin()) {
      <a class="plan tq-card" routerLink="/school-settings">
        <div class="pi"><ion-icon name="shield-checkmark-outline" /></div>
        <div class="grow">
          <div class="pt">{{ d.subscription?.plan }} plan</div>
          <div class="ps">{{ d.subscription?.daysLeft }} days left · ends {{ fmt(d.subscription?.endDate) }}</div>
          @if (d.subscription?.usage; as u) {
            <div class="bar"><span [style.width.%]="pct(u.students, u.maxStudents)"></span></div>
            <div class="ps">{{ u.students }} / {{ u.maxStudents }} students · {{ u.branches }} / {{ u.maxBranches }} branches</div>
          }
        </div>
        @if ((d.subscription?.daysLeft ?? 99) <= 15) { <span class="tq-chip warn">Renew soon</span> }
      </a>
      }

      <!-- KPIs -->
      <div class="kpis">
        @for (k of kpis(); track k.label) {
          <a class="kpi tq-card" [routerLink]="k.url">
            <span class="ki" [style.background]="k.bg" [style.color]="k.fg"><ion-icon [name]="k.icon" /></span>
            <span class="kv">{{ k.value }}</span>
            <span class="kl">{{ k.label }}</span>
            @if (k.sub) { <span class="ks">{{ k.sub }}</span> }
          </a>
        }
      </div>

      <!-- fees -->
      @if (d.fees; as f) {
        <div class="tq-section-title">Fee collection</div>
        <a class="tq-card box" routerLink="/m/fee-invoices">
          <div class="frow">
            <div><small>Collected</small><b class="ok">{{ inr(f.collected) }}</b></div>
            <div><small>Due</small><b class="bad">{{ inr(f.due) }}</b></div>
            <div><small>Rate</small><b>{{ f.collectionRate }}%</b></div>
          </div>
          <div class="bar big"><span [style.width.%]="f.collectionRate"></span></div>
          @if (f.overdueInvoices) { <div class="note"><ion-icon name="warning-outline" /> {{ f.overdueInvoices }} overdue invoice(s)</div> }
          @if (maxMonth() > 0) {
            <div class="chart" aria-label="Fees collected in the last 6 months">
              @for (m of f.byMonth; track m.month) {
                <div class="col"><span class="cv" [style.height.%]="(m.value / maxMonth()) * 100"></span><small>{{ mon(m.month) }}</small></div>
              }
            </div>
          }
        </a>
      }

      <!-- attendance -->
      @if (d.attendance; as a) {
        <div class="tq-section-title">Attendance today</div>
        <a class="tq-card box" routerLink="/attendance">
          <div class="frow">
            <div><small>Present</small><b class="ok">{{ a.today.present }}</b></div>
            <div><small>Absent</small><b class="bad">{{ a.today.absent }}</b></div>
            <div><small>Classes marked</small><b>{{ a.today.classesMarked }} / {{ a.today.classes }}</b></div>
          </div>
          <div class="chart" aria-label="Attendance in the last 7 days">
            @for (x of a.last7Days; track x.date) {
              <div class="col"><span class="cv att" [style.height.%]="x.percentage ?? 0"></span><small>{{ day(x.date) }}</small></div>
            }
          </div>
        </a>
      }

      <!-- to do -->
      @if (todo().length) {
        <div class="tq-section-title">Needs your attention</div>
        <div class="tq-card list">
          @for (t of todo(); track t.text) {
            <a class="li" [routerLink]="t.url"><span class="ld" [style.background]="t.bg" [style.color]="t.fg"><ion-icon [name]="t.icon" /></span><span class="lt">{{ t.text }}</span><ion-icon name="chevron-forward-outline" class="chev" /></a>
          }
        </div>
      }

      <!-- upcoming -->
      @if (upcoming().length) {
        <div class="tq-section-title">Coming up</div>
        <div class="tq-card list">
          @for (u of upcoming(); track u.key) {
            <a class="li" [routerLink]="u.url"><span class="ld" [style.background]="u.bg" [style.color]="u.fg"><ion-icon [name]="u.icon" /></span>
              <span class="lt"><b>{{ u.title }}</b><small>{{ u.when }}</small></span></a>
          }
        </div>
      }

      @if (d.fees?.recentPayments?.length) {
        <div class="tq-section-title">Recent payments</div>
        <div class="tq-card list">
          @for (p of d.fees.recentPayments; track $index) {
            <div class="li"><span class="ld" style="background:#e8f8ee;color:#15803d"><ion-icon name="cash-outline" /></span>
              <span class="lt"><b>{{ p.student || 'Student' }}</b><small>{{ p.mode }} · {{ fmt(p.paidAt) }}</small></span><b class="amt">{{ inr(p.amount) }}</b></div>
          }
        </div>
      }
    }
  `,
  styles: `
    :host { display: block; margin-top: 14px; }
    .plan { display: flex; align-items: center; gap: 12px; padding: 14px; text-decoration: none; color: var(--tq-text); }
    .pi { width: 44px; height: 44px; flex: 0 0 44px; border-radius: 14px; display: grid; place-items: center; font-size: 22px; background: #eef3ff; color: var(--tq-blue); }
    .grow { flex: 1; min-width: 0; }
    .pt { font-weight: 750; font-size: 15.5px; }
    .ps { font-size: 12.5px; color: var(--tq-muted); margin-top: 2px; }
    .bar { height: 7px; border-radius: 99px; background: #e2e8f0; overflow: hidden; margin: 8px 0 4px; }
    .bar span { display: block; height: 100%; border-radius: 99px; background: linear-gradient(90deg, #1ea7ff, #1447e6); }
    .bar.big { height: 9px; margin: 12px 0 6px; }
    .tq-chip.warn { background: #fff5e0; color: #b45309; }
    .kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
    .kpi { display: flex; flex-direction: column; gap: 2px; padding: 14px; text-decoration: none; color: var(--tq-text); }
    .ki { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; font-size: 19px; margin-bottom: 8px; }
    .kv { font-size: 22px; font-weight: 800; letter-spacing: -0.5px; }
    .kl { font-size: 13px; font-weight: 600; }
    .ks { font-size: 12px; color: var(--tq-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .box { display: block; padding: 14px; text-decoration: none; color: var(--tq-text); }
    .frow { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .frow small { display: block; font-size: 12px; color: var(--tq-muted); }
    .frow b { font-size: 17px; }
    .ok { color: #15803d; } .bad { color: #dc2626; }
    .note { display: flex; align-items: center; gap: 6px; font-size: 13px; color: #b45309; margin-top: 6px; }
    .chart { display: flex; align-items: flex-end; gap: 8px; height: 96px; margin-top: 14px; }
    .col { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px; }
    .cv { width: 100%; max-width: 30px; min-height: 3px; border-radius: 6px 6px 3px 3px; background: linear-gradient(180deg, #1ea7ff, #1447e6); }
    .cv.att { background: linear-gradient(180deg, #34d399, #16a34a); }
    .col small { font-size: 10.5px; color: var(--tq-muted); }
    .list { overflow: hidden; }
    .li { display: flex; align-items: center; gap: 12px; padding: 12px 14px; text-decoration: none; color: var(--tq-text); }
    .li + .li { border-top: 1px solid var(--tq-border); }
    .ld { width: 36px; height: 36px; flex: 0 0 36px; border-radius: 11px; display: grid; place-items: center; font-size: 18px; }
    .lt { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 14.5px; }
    .lt small { font-size: 12.5px; color: var(--tq-muted); }
    .chev { color: #94a3b8; }
    .amt { font-size: 14.5px; color: #15803d; }
  `,
})
export class SchoolDashComponent {
  readonly d = input<any>(null);
  readonly admin = input(true);
  protected fmt = formatValue;
  protected inr = inr;
  protected pct = (a: number, b: number) => (b ? Math.min(100, (a / b) * 100) : 0);
  protected mon = (k: string) => new Date(k + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short' });
  protected day = (k: string) => new Date(k + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'narrow' });
  protected maxMonth = computed(() => Math.max(0, ...((this.d()?.fees?.byMonth || []) as any[]).map((m) => m.value)));

  protected kpis = computed(() => {
    const d = this.d();
    if (!d) return [];
    const out: { label: string; value: string | number; sub?: string; icon: string; url: string; bg: string; fg: string }[] = [];
    if (d.people) out.push({ label: 'Students', value: d.people.students, sub: `${d.people.classes} classes`, icon: 'people-outline', url: '/m/students', bg: '#e8efff', fg: '#1447e6' });
    if (d.teachers !== undefined) out.push({ label: 'Teachers', value: d.teachers, icon: 'person-outline', url: '/m/teachers', bg: '#f3ecff', fg: '#7c3aed' });
    if (d.parents !== undefined) out.push({ label: 'Parents', value: d.parents, icon: 'home-outline', url: '/m/parents', bg: '#ffeef3', fg: '#be185d' });
    if (d.attendance) out.push({ label: 'Attendance', value: d.attendance.today.percentage === null ? '—' : d.attendance.today.percentage + '%', sub: d.attendance.today.marked ? 'today' : 'not marked yet', icon: 'checkmark-done-outline', url: '/attendance', bg: '#e8f8ee', fg: '#15803d' });
    if (d.fees) out.push({ label: 'Fees due', value: inr(d.fees.due), sub: `${d.fees.collectionRate}% collected`, icon: 'wallet-outline', url: '/m/fee-invoices', bg: '#fff5e0', fg: '#b45309' });
    if (d.leaves) out.push({ label: 'Leave requests', value: d.leaves.pending, sub: 'waiting', icon: 'calendar-clear-outline', url: '/m/leaves', bg: '#e0f7fa', fg: '#0e7490' });
    if (d.admissions) out.push({ label: 'Admissions', value: d.admissions.pending, sub: 'to review', icon: 'document-text-outline', url: '/m/admissions', bg: '#eef2ff', fg: '#4338ca' });
    return out;
  });

  protected todo = computed(() => {
    const d = this.d();
    if (!d) return [];
    const out: { text: string; url: string; icon: string; bg: string; fg: string }[] = [];
    if (d.leaves?.pending) out.push({ text: `${d.leaves.pending} leave request(s) to approve`, url: '/m/leaves', icon: 'calendar-clear-outline', bg: '#e0f7fa', fg: '#0e7490' });
    if (d.admissions?.pending) out.push({ text: `${d.admissions.pending} admission(s) to review`, url: '/m/admissions', icon: 'document-text-outline', bg: '#eef2ff', fg: '#4338ca' });
    if (d.fees?.overdueInvoices) out.push({ text: `${d.fees.overdueInvoices} overdue fee invoice(s)`, url: '/m/fee-invoices', icon: 'wallet-outline', bg: '#fff5e0', fg: '#b45309' });
    if (d.attendance && d.attendance.today.classesMarked < d.attendance.today.classes) out.push({ text: `Attendance not marked for ${d.attendance.today.classes - d.attendance.today.classesMarked} class(es)`, url: '/attendance', icon: 'checkmark-done-outline', bg: '#e8f8ee', fg: '#15803d' });
    for (const s of d.lowStock || []) out.push({ text: `Low stock: ${s.name} (${s.quantity}${s.unit ? ' ' + s.unit : ''} left)`, url: '/m/inventory', icon: 'cube-outline', bg: '#fdecec', fg: '#dc2626' });
    return out;
  });

  protected upcoming = computed(() => {
    const d = this.d();
    if (!d) return [];
    const out: { key: string; title: string; when: string; url: string; icon: string; bg: string; fg: string; at: number }[] = [];
    for (const e of d.events || []) out.push({ key: 'e' + e._id, title: e.name, when: formatValue(e.date), url: `/m/events/${e._id}`, icon: 'sparkles-outline', bg: '#f3ecff', fg: '#7c3aed', at: +new Date(e.date) });
    for (const x of d.exams || []) out.push({ key: 'x' + x._id, title: x.name, when: 'Exam · ' + formatValue(x.startDate), url: `/m/exams/${x._id}`, icon: 'school-outline', bg: '#ffeef3', fg: '#be185d', at: +new Date(x.startDate) });
    for (const m of d.meetings || []) out.push({ key: 'm' + m._id, title: m.title, when: 'Meeting · ' + formatValue(m.scheduledAt), url: `/m/meetings/${m._id}`, icon: 'videocam-outline', bg: '#e0f7fa', fg: '#0e7490', at: +new Date(m.scheduledAt) });
    return out.sort((a, b) => a.at - b.at).slice(0, 6);
  });
}
