import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IonButtons, IonContent, IonHeader, IonMenuButton, IonRefresher, IonRefresherContent, IonSpinner, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { BarsComponent } from '../shared/bars.component';

const inr = (n: number) => '₹' + Math.round(n || 0).toLocaleString('en-IN');

/** School Admin: reports & analytics (GET /school/reports/overview, needs the REPORTS module). */
@Component({
  selector: 'app-school-reports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonSpinner, IonRefresher, IonRefresherContent, BarsComponent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>Reports</ion-title></ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="load().then(() => $any($event.target).complete())"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        @if (err()) {
          <div class="tq-card tq-pad err">{{ err() }}</div>
        } @else if (!r()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else {
          <div class="kpis">
            <div class="tq-card k"><small>Students</small><b>{{ r().totals.students }}</b></div>
            <div class="tq-card k"><small>Teachers</small><b>{{ r().totals.teachers }}</b></div>
            <div class="tq-card k"><small>Attendance (30 days)</small><b>{{ r().attendanceLast30Days.presentPercentage === null ? '—' : r().attendanceLast30Days.presentPercentage + '%' }}</b></div>
            <div class="tq-card k"><small>Fees collected</small><b>{{ r().fees.collectionRate }}%</b></div>
          </div>
          <div class="tq-section-title">Fees</div>
          <div class="tq-card tq-pad">
            <app-bars [rows]="feeRows()" color="linear-gradient(90deg,#34d399,#16a34a)" />
          </div>
          <div class="tq-section-title">Students by class</div>
          <div class="tq-card tq-pad"><app-bars [rows]="classRows()" /></div>
          <div class="tq-section-title">Admissions</div>
          <div class="tq-card tq-pad"><app-bars [rows]="admRows()" color="linear-gradient(90deg,#a78bfa,#7c3aed)" /></div>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .k { padding: 14px; } .k small { display: block; font-size: 12px; color: var(--tq-muted); } .k b { font-size: 22px; letter-spacing: -0.5px; }
    .err { color: #b45309; }
  `,
})
export class SchoolReportsPage {
  private api = inject(ApiService);
  protected r = signal<any>(null);
  protected err = signal('');
  protected feeRows = computed(() => {
    const f = this.r()?.fees;
    return f ? [{ label: 'Billed', value: f.billed, text: inr(f.billed) }, { label: 'Collected', value: f.collected, text: inr(f.collected) }, { label: 'Due', value: f.due, text: inr(f.due) }] : [];
  });
  protected classRows = computed(() => (this.r()?.studentsByClass || []).map((c: any) => ({ label: `${c.label}${c.board ? ' · ' + c.board : ''}`, value: c.students })));
  protected admRows = computed(() => Object.entries(this.r()?.admissionsByStatus || {}).map(([k, v]) => ({ label: k, value: v as number })));

  ionViewWillEnter() {
    this.load();
  }
  async load() {
    try {
      this.r.set((await this.api.get('/school/reports/overview')).data);
      this.err.set('');
    } catch (e: any) {
      this.err.set(e.message);
    }
  }
}
