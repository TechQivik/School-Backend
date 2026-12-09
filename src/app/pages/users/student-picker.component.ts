import { ChangeDetectionStrategy, Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import {
  IonButton, IonButtons, IonCheckbox, IonContent, IonFooter, IonHeader, IonIcon, IonSearchbar, IonSpinner, IonTitle, IonToolbar, ModalController,
} from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { initials, tint } from '../../core/format';

export interface PickedStudent { _id: string; name: string; admissionNo?: string; }

/** Modal: search the school's students and pick one (student login) or several (parent login). */
@Component({
  selector: 'app-student-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonTitle, IonButtons, IonButton, IonContent, IonSearchbar, IonCheckbox, IonFooter, IonSpinner, IonIcon],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-button (click)="close()">Cancel</ion-button></ion-buttons>
        <ion-title>{{ title }}</ion-title>
      </ion-toolbar>
      <ion-toolbar class="tq-sub">
        <ion-searchbar class="tq-search" placeholder="Search by name or admission no." [debounce]="350" (ionInput)="search($any($event.target).value)" />
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        @if (selected().length) {
          <div class="chips">
            @for (s of selected(); track s._id) {
              <button type="button" class="chip" (click)="toggle(s)">{{ s.name }} <ion-icon name="close-circle" /></button>
            }
          </div>
        }
        @if (loading()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else if (!results().length) {
          <div class="tq-card tq-empty"><div class="ico"><ion-icon name="people-outline" /></div><h3>No students found</h3><p>Students are added in the Students module.</p></div>
        } @else {
          @for (s of results(); track s._id) {
            <button type="button" class="row tq-card" [class.on]="isSelected(s)" (click)="toggle(s)">
              <div class="tq-avatar" [style.background]="tone(s.name).bg" [style.color]="tone(s.name).fg">{{ ini(s.name) }}</div>
              <div class="grow">
                <div class="t">{{ s.name }}</div>
                <div class="st">{{ s.admissionNo ? 'Adm. ' + s.admissionNo : '' }}{{ s.rollNo ? ' · Roll ' + s.rollNo : '' }}</div>
              </div>
              <ion-checkbox [checked]="isSelected(s)" aria-hidden="true" />
            </button>
          }
        }
      </div>
    </ion-content>
    <ion-footer class="ion-no-border foot">
      <ion-button class="tq-btn tq-btn-gradient" expand="block" (click)="done()">
        {{ selected().length ? 'Link ' + selected().length + (selected().length === 1 ? ' student' : ' students') : 'Link no students' }}
      </ion-button>
    </ion-footer>
  `,
  styles: `
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; border: 0; background: #e8efff; color: var(--tq-blue); font-weight: 600; font-size: 13px; }
    .row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 8px; text-align: left; font: inherit; color: var(--tq-text); }
    .row.on { border-color: var(--tq-blue); background: #f5f8ff; }
    .grow { flex: 1; min-width: 0; }
    .t { font-weight: 650; font-size: 15px; }
    .st { font-size: 13px; color: var(--tq-muted); margin-top: 2px; }
    ion-checkbox { pointer-events: none; }
    .foot { padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid var(--tq-border); }
  `,
})
export class StudentPickerComponent implements OnInit {
  @Input() title = 'Link children';
  @Input() multiple = true;
  @Input() initial: PickedStudent[] = [];

  private api = inject(ApiService);
  private modal = inject(ModalController);
  protected results = signal<any[]>([]);
  protected selected = signal<PickedStudent[]>([]);
  protected loading = signal(true);
  protected ini = initials;
  protected tone = tint;
  private selectedIds = computed(() => new Set(this.selected().map((s) => String(s._id))));

  ngOnInit() {
    this.selected.set([...(this.initial || [])]);
    this.search('');
  }

  isSelected(s: any) {
    return this.selectedIds().has(String(s._id));
  }

  async search(q: string) {
    this.loading.set(true);
    try {
      const r = await this.api.get('/school/students', { q: q || '', limit: 50 });
      this.results.set(r.data.items || []);
    } catch {
      this.results.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  toggle(s: any) {
    const pick: PickedStudent = { _id: s._id, name: s.name, admissionNo: s.admissionNo };
    if (this.isSelected(s)) this.selected.update((l) => l.filter((x) => String(x._id) !== String(s._id)));
    else this.selected.update((l) => (this.multiple ? [...l, pick] : [pick]));
  }

  close() {
    this.modal.dismiss(null, 'cancel');
  }

  done() {
    this.modal.dismiss(this.selected(), 'confirm');
  }
}
