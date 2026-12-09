import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IonButtons, IonContent, IonHeader, IonMenuButton, IonRefresher, IonRefresherContent, IonSpinner, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { formatValue } from '../../core/modules';
import { roleLabel } from '../../core/format';
import { BarsComponent } from '../shared/bars.component';

const inr = (n: number) => '₹' + Math.round(n || 0).toLocaleString('en-IN');

/** Super Admin: platform-wide analytics (GET /admin/reports/overview). */
@Component({
  selector: 'app-platform-reports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonSpinner, IonRefresher, IonRefresherContent, BarsComponent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>Reports</ion-title></ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="load().then(() => $any($event.target).complete())"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        @if (err()) { <div class="tq-card tq-pad">{{ err() }}</div> }
        @else if (!r()) { <div class="tq-empty"><ion-spinner /></div> }
        @else {
          <div class="kpis">
            <div class="tq-card k"><small>Schools</small><b>{{ r().totals.schools }}</b></div>
            <div class="tq-card k"><small>Active plans</small><b>{{ r().totals.activeSubscriptions }}</b></div>
            <div class="tq-card k"><small>Monthly revenue</small><b>{{ inr(r().totals.mrr) }}</b></div>
            <div class="tq-card k"><small>Yearly revenue</small><b>{{ inr(r().totals.arr) }}</b></div>
            <div class="tq-card k"><small>Students</small><b>{{ r().totals.students }}</b></div>
            <div class="tq-card k"><small>Teachers</small><b>{{ r().totals.teachers }}</b></div>
          </div>
          <div class="tq-section-title">Revenue by month</div>
          <div class="tq-card tq-pad"><app-bars [rows]="revRows()" color="linear-gradient(90deg,#34d399,#16a34a)" /></div>
          <div class="tq-section-title">Top schools by students</div>
          <div class="tq-card tq-pad"><app-bars [rows]="topRows()" /></div>
          <div class="tq-section-title">Plans</div>
          <div class="tq-card tq-pad"><app-bars [rows]="planRows()" color="linear-gradient(90deg,#a78bfa,#7c3aed)" /></div>
          <div class="tq-section-title">Users by role</div>
          <div class="tq-card tq-pad"><app-bars [rows]="roleRows()" color="linear-gradient(90deg,#f472b6,#be185d)" /></div>
          <div class="tq-section-title">Classes by board</div>
          <div class="tq-card tq-pad"><app-bars [rows]="boardRows()" color="linear-gradient(90deg,#fbbf24,#d97706)" /></div>
          @if (r().expiringSoon.length) {
            <div class="tq-section-title">Expiring in 30 days</div>
            <div class="tq-card tq-pad exp">
              @for (x of r().expiringSoon; track $index) { <div><b>{{ x.school }}</b> · {{ x.plan }} · ends {{ fmt(x.endDate) }}</div> }
            </div>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .k { padding: 14px; } .k small { display: block; font-size: 12px; color: var(--tq-muted); } .k b { font-size: 20px; letter-spacing: -0.4px; }
    .exp div { font-size: 13.5px; padding: 6px 0; } .exp div + div { border-top: 1px solid var(--tq-border); }
  `,
})
export class PlatformReportsPage {
  private api = inject(ApiService);
  protected r = signal<any>(null);
  protected err = signal('');
  protected inr = inr;
  protected fmt = formatValue;
  protected revRows = computed(() => (this.r()?.revenueByMonth || []).map((m: any) => ({ label: new Date(m.month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }), value: m.value, text: inr(m.value) })));
  protected topRows = computed(() => (this.r()?.topSchools || []).map((s: any) => ({ label: s.name, value: s.students })));
  protected planRows = computed(() => (this.r()?.planDistribution || []).map((p: any) => ({ label: p.plan, value: p.schools })));
  protected roleRows = computed(() => Object.entries(this.r()?.usersByRole || {}).map(([k, v]) => ({ label: roleLabel(k as any), value: v as number })));
  protected boardRows = computed(() => (this.r()?.classesByBoard || []).map((b: any) => ({ label: b.board || '—', value: b.classes })));

  ionViewWillEnter() {
    this.load();
  }
  async load() {
    try {
      this.r.set((await this.api.get('/admin/reports/overview')).data);
      this.err.set('');
    } catch (e: any) {
      this.err.set(e.message);
    }
  }
}
