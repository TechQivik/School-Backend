import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonFooter, IonHeader, IonIcon, IonInput, IonSelect, IonSelectOption, IonSpinner,
  IonTitle, IonToolbar,
} from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { initials, tint } from '../../core/format';

type Status = 'PRESENT' | 'ABSENT' | 'LATE';
interface Row { id: string; name: string; rollNo?: string; status: Status; }

// Today's date on the device's own clock (toISOString would give the UTC date, which is wrong before 5:30 AM in India).
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

@Component({
  selector: 'app-attendance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent, IonFooter, IonSelect, IonSelectOption, IonInput,
    IonButton, IonSpinner, IonIcon],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-back-button defaultHref="/home" text="" /></ion-buttons>
        <ion-title>Attendance</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        <section class="tq-card tq-pad controls">
          <ion-select class="tq-input" fill="outline" label="Class" labelPlacement="floating" interface="action-sheet" placeholder="Choose a class"
            [value]="classId()" (ionChange)="pickClass($event.detail.value)">
            @for (c of classes(); track c._id) {
              <ion-select-option [value]="c._id">{{ c.name }}{{ c.section ? ' – ' + c.section : '' }}</ion-select-option>
            }
          </ion-select>
          <ion-input class="tq-input" fill="outline" label="Date" labelPlacement="stacked" type="date" [value]="date()" [max]="today" (ionChange)="date.set($any($event.detail.value))" />
        </section>

        @if (loading()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else if (!classes().length) {
          <div class="tq-card tq-empty"><div class="ico"><ion-icon name="grid-outline" /></div><h3>No classes yet</h3><p>Ask your school admin to create classes first.</p></div>
        } @else if (!classId()) {
          <div class="tq-card tq-empty"><div class="ico"><ion-icon name="checkmark-done-outline" /></div><h3>Choose a class</h3><p>Pick a class above to load its students.</p></div>
        } @else if (!rows().length) {
          <div class="tq-card tq-empty"><div class="ico"><ion-icon name="people-outline" /></div><h3>No students</h3><p>This class has no active students.</p></div>
        } @else {
          <div class="summary">
            <div class="sum p"><b>{{ count('PRESENT') }}</b><span>Present</span></div>
            <div class="sum a"><b>{{ count('ABSENT') }}</b><span>Absent</span></div>
            <div class="sum l"><b>{{ count('LATE') }}</b><span>Late</span></div>
          </div>
          <div class="tq-section-title">
            {{ rows().length }} students
            <button class="link" type="button" (click)="markAll('PRESENT')">Mark all present</button>
          </div>
          @for (r of rows(); track r.id) {
            <div class="row tq-card">
              <div class="tq-avatar" [style.background]="tone(r.name).bg" [style.color]="tone(r.name).fg">{{ ini(r.name) }}</div>
              <div class="grow">
                <div class="name">{{ r.name }}</div>
                @if (r.rollNo) { <div class="roll">Roll {{ r.rollNo }}</div> }
              </div>
              <div class="pick" role="radiogroup" [attr.aria-label]="'Attendance for ' + r.name">
                <button type="button" class="p" [class.on]="r.status === 'PRESENT'" (click)="setStatus(r.id, 'PRESENT')" aria-label="Present">P</button>
                <button type="button" class="a" [class.on]="r.status === 'ABSENT'" (click)="setStatus(r.id, 'ABSENT')" aria-label="Absent">A</button>
                <button type="button" class="l" [class.on]="r.status === 'LATE'" (click)="setStatus(r.id, 'LATE')" aria-label="Late">L</button>
              </div>
            </div>
          }
        }
      </div>
    </ion-content>
    @if (rows().length) {
      <ion-footer class="ion-no-border foot">
        <ion-button class="tq-btn tq-btn-gradient" expand="block" (click)="submit()" [disabled]="saving()">
          @if (saving()) { <ion-spinner name="crescent" /> } @else { Save attendance · {{ rows().length }} students }
        </ion-button>
      </ion-footer>
    }
  `,
  styles: `
    .controls { display: grid; gap: 0; }
    .controls ion-input { margin-bottom: 0; }
    .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 14px; }
    .sum { border-radius: 14px; padding: 12px; text-align: center; }
    .sum b { display: block; font-size: 22px; font-weight: 750; }
    .sum span { font-size: 12px; font-weight: 600; }
    .sum.p { background: #e8f8ee; color: #15803d; }
    .sum.a { background: #fdecec; color: #b91c1c; }
    .sum.l { background: #fff5e0; color: #b45309; }
    .link { background: none; border: 0; color: var(--tq-blue); font-weight: 650; font-size: 13px; text-transform: none; letter-spacing: 0; padding: 0; }
    .row { display: flex; align-items: center; gap: 12px; padding: 10px 12px; margin-bottom: 8px; }
    .grow { flex: 1; min-width: 0; }
    .name { font-weight: 650; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .roll { font-size: 12.5px; color: var(--tq-muted); margin-top: 2px; }
    .pick { display: flex; gap: 6px; }
    .pick button { width: 38px; height: 38px; border-radius: 11px; border: 1.5px solid var(--tq-border); background: #fff; font-weight: 700; color: #94a3b8; font-size: 14px; }
    .pick .p.on { background: #16a34a; border-color: #16a34a; color: #fff; }
    .pick .a.on { background: #dc2626; border-color: #dc2626; color: #fff; }
    .pick .l.on { background: #f59e0b; border-color: #f59e0b; color: #fff; }
    .foot { padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid var(--tq-border); }
  `,
})
export class AttendancePage {
  private api = inject(ApiService);
  private ui = inject(UiService);

  protected today = localToday();
  protected classes = signal<any[]>([]);
  protected classId = signal<string>('');
  protected date = signal(localToday());
  protected rows = signal<Row[]>([]);
  protected loading = signal(true);
  protected saving = signal(false);
  protected ini = initials;
  protected tone = tint;
  private counts = computed(() => {
    const c: Record<Status, number> = { PRESENT: 0, ABSENT: 0, LATE: 0 };
    for (const r of this.rows()) c[r.status]++;
    return c;
  });
  protected count(s: Status) {
    return this.counts()[s];
  }

  constructor() {
    this.loadClasses();
  }

  async loadClasses() {
    try {
      const r = await this.api.get('/school/classes', { limit: 100 });
      this.classes.set(r.data.items || []);
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  async pickClass(id: string) {
    this.classId.set(id);
    this.loading.set(true);
    try {
      const r = await this.api.get('/school/students', { classId: id, limit: 100 });
      const students = (r.data.items || []).filter((s: any) => (s.status || 'ACTIVE') === 'ACTIVE');
      students.sort((a: any, b: any) => String(a.rollNo || a.name).localeCompare(String(b.rollNo || b.name), undefined, { numeric: true }));
      this.rows.set(students.map((s: any) => ({ id: s._id, name: s.name, rollNo: s.rollNo, status: 'PRESENT' as Status })));
    } catch (e) {
      this.ui.error(e);
      this.rows.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  setStatus(id: string, status: Status) {
    this.rows.update((rows) => rows.map((r) => (r.id === id ? { ...r, status } : r)));
  }

  markAll(status: Status) {
    this.rows.update((rows) => rows.map((r) => ({ ...r, status })));
  }

  async submit() {
    const cls = this.classes().find((c) => c._id === this.classId());
    if (!cls) return;
    this.saving.set(true);
    try {
      await this.api.post('/school/attendance/mark', {
        type: 'STUDENT',
        date: this.date(),
        classId: cls._id,
        branchId: cls.branchId,
        records: this.rows().map((r) => ({ personId: r.id, status: r.status })),
      });
      await this.ui.toast('Attendance saved', 'success');
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.saving.set(false);
    }
  }
}
