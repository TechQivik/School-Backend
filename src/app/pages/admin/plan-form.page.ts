import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton, IonButton, IonButtons, IonCheckbox, IonContent, IonHeader, IonIcon, IonInput, IonSegment, IonSegmentButton, IonSpinner,
  IonTextarea, IonTitle, IonToggle, IonToolbar, NavController,
} from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';

/** Every module a plan can unlock (same list as the website). */
export const ALL_MODULES = ['STUDENTS', 'TEACHERS', 'PARENTS', 'ADMISSIONS', 'ACADEMIC_YEAR', 'STUDENT_ATTENDANCE', 'STAFF_ATTENDANCE', 'DAILY_ACTIVITIES',
  'HOMEWORK', 'LEAVE', 'EXAMS', 'FEES', 'TIMETABLE', 'ONLINE_PAYMENT', 'CHAT', 'NOTIFICATIONS', 'TRANSPORT', 'PAYROLL', 'INVENTORY', 'EVENTS',
  'CERTIFICATES', 'PORTFOLIO', 'ONLINE_ADMISSION', 'MEETINGS', 'REPORTS', 'WEBSITE', 'MULTI_BRANCH', 'AI_ASSISTANT'];

/** Super Admin: create or edit a subscription plan and pick its modules. */
@Component({
  selector: 'app-plan-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent, IonInput, IonTextarea, IonSegment, IonSegmentButton,
    IonCheckbox, IonToggle, IonButton, IonIcon, IonSpinner],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-back-button defaultHref="/admin/plans" text="" /></ion-buttons>
        <ion-title>{{ id ? 'Edit plan' : 'Create plan' }}</ion-title>
        @if (id) {
          <ion-buttons slot="end"><ion-button (click)="remove()" aria-label="Delete plan"><ion-icon slot="icon-only" name="trash-outline" /></ion-button></ion-buttons>
        }
      </ion-toolbar>
    </ion-header>
    <ion-content>
      @if (id && !loaded()) {
        <div class="tq-empty"><ion-spinner /></div>
      } @else {
        <form class="tq-page" (ngSubmit)="save()">
          <div class="tq-section-title">Plan details</div>
          <div class="tq-card tq-pad">
            <ion-input class="tq-input" fill="outline" label="Plan name *" labelPlacement="floating" name="name" [(ngModel)]="f.name" />
            @if (!id) {
              <ion-input class="tq-input" fill="outline" label="Code * (e.g. PRO)" labelPlacement="floating" name="code" [(ngModel)]="f.code" autocapitalize="characters" />
            } @else {
              <div class="code">Code: <b>{{ f.code }}</b> (cannot be changed)</div>
            }
            <ion-input class="tq-input" fill="outline" label="Price (₹) *" labelPlacement="floating" type="number" inputmode="numeric" name="price" [(ngModel)]="f.price" />
            <div class="lbl">Billing</div>
            <ion-segment class="tq-segment" [value]="f.billingCycle" (ionChange)="f.billingCycle = $any($event.detail.value)">
              <ion-segment-button value="YEARLY">Yearly</ion-segment-button>
              <ion-segment-button value="MONTHLY">Monthly</ion-segment-button>
            </ion-segment>
            <div class="two">
              <ion-input class="tq-input" fill="outline" label="Max students" labelPlacement="floating" type="number" inputmode="numeric" name="maxStudents" [(ngModel)]="f.maxStudents" />
              <ion-input class="tq-input" fill="outline" label="Max branches" labelPlacement="floating" type="number" inputmode="numeric" name="maxBranches" [(ngModel)]="f.maxBranches" />
            </div>
            <ion-textarea class="tq-input" fill="outline" label="Description" labelPlacement="floating" [autoGrow]="true" rows="2" name="description" [(ngModel)]="f.description" />
            @if (id) {
              <div class="active"><span>Plan is active (schools can be given this plan)</span><ion-toggle [checked]="f.isActive !== false" (ionChange)="f.isActive = $event.detail.checked" aria-label="Plan active" /></div>
            }
          </div>

          <div class="tq-section-title">
            Modules · {{ selected().size }} of {{ all.length }}
            <button type="button" class="link" (click)="toggleAll()">{{ allOn() ? 'Clear all' : 'Select all' }}</button>
          </div>
          <div class="tq-card mods">
            @for (m of all; track m) {
              <button type="button" class="mod" [class.on]="selected().has(m)" (click)="toggle(m)">
                <ion-checkbox [checked]="selected().has(m)" aria-hidden="true" />
                <span>{{ pretty(m) }}</span>
              </button>
            }
          </div>

          <ion-button class="tq-btn tq-btn-gradient submit" expand="block" type="submit" [disabled]="busy()">
            @if (busy()) { <ion-spinner name="crescent" /> } @else { {{ id ? 'Save changes' : 'Create plan' }} }
          </ion-button>
        </form>
      }
    </ion-content>
  `,
  styles: `
    .tq-card ion-textarea { margin-bottom: 0; }
    .code { font-size: 13.5px; color: var(--tq-muted); margin: 0 2px 14px; }
    .lbl { font-size: 13px; font-weight: 600; color: #334155; margin: 0 0 8px 2px; }
    ion-segment { margin-bottom: 14px; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .active { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; font-size: 14px; font-weight: 500; }
    .link { background: none; border: 0; color: var(--tq-blue); font-weight: 650; font-size: 13px; text-transform: none; letter-spacing: 0; padding: 0; }
    .mods { display: grid; grid-template-columns: 1fr 1fr; padding: 6px; }
    .mod { display: flex; align-items: center; gap: 8px; padding: 10px 8px; border: 0; background: none; border-radius: 10px; text-align: left; font: inherit; font-size: 13px; color: #334155; text-transform: capitalize; }
    .mod.on { background: #f0f5ff; color: var(--tq-blue); font-weight: 600; }
    .mod ion-checkbox { pointer-events: none; --size: 18px; }
    .submit { margin-top: 18px; }
  `,
})
export class PlanFormPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  private nav = inject(NavController);
  protected id = inject(ActivatedRoute).snapshot.paramMap.get('id');
  protected all = ALL_MODULES;
  protected loaded = signal(false);
  protected busy = signal(false);
  protected selected = signal<Set<string>>(new Set());
  protected allOn = computed(() => this.selected().size === ALL_MODULES.length);
  protected f: any = { name: '', code: '', price: null, billingCycle: 'YEARLY', maxStudents: 500, maxBranches: 1, description: '', isActive: true };
  protected pretty = (m: string) => m.replaceAll('_', ' ').toLowerCase();

  constructor() {
    if (this.id) this.loadPlan();
  }

  private async loadPlan() {
    try {
      const fromCache = this.api.peek('/plans')?.data?.items;
      const items = fromCache || (await this.api.get('/plans')).data.items;
      const p = items.find((x: any) => x._id === this.id);
      if (!p) throw new Error('Plan not found.');
      this.f = { ...this.f, ...p };
      this.selected.set(new Set(p.modules || []));
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.loaded.set(true);
    }
  }

  toggle(m: string) {
    const s = new Set(this.selected());
    s.has(m) ? s.delete(m) : s.add(m);
    this.selected.set(s);
  }

  toggleAll() {
    this.selected.set(this.allOn() ? new Set() : new Set(ALL_MODULES));
  }

  async remove() {
    if (!(await this.ui.confirm('Delete this plan?', 'Only possible when no school has ever used it. Otherwise switch it off (Active) instead.', 'Delete'))) return;
    try {
      await this.api.delete(`/plans/${this.id}`);
      await this.ui.toast('Plan deleted', 'success');
      this.nav.back();
    } catch (e) {
      this.ui.error(e);
    }
  }

  async save() {
    const f = this.f;
    if (!String(f.name || '').trim()) return this.ui.toast('Plan name is required', 'danger');
    if (!this.id && !String(f.code || '').trim()) return this.ui.toast('Code is required', 'danger');
    if (f.price === null || f.price === '' || Number(f.price) < 0) return this.ui.toast('Enter a valid price', 'danger');
    if (!this.selected().size) return this.ui.toast('Pick at least one module', 'danger');

    const body: any = {
      name: f.name.trim(), price: Number(f.price), billingCycle: f.billingCycle, description: f.description || '',
      maxStudents: Number(f.maxStudents) || 0, maxBranches: Math.max(1, Number(f.maxBranches) || 1), modules: ALL_MODULES.filter((m) => this.selected().has(m)),
    };
    this.busy.set(true);
    try {
      if (this.id) await this.api.patch(`/plans/${this.id}`, { ...body, isActive: f.isActive !== false });
      else await this.api.post('/plans', { ...body, code: f.code.trim().toUpperCase() });
      await this.ui.toast(this.id ? 'Plan saved' : 'Plan created', 'success');
      this.nav.back();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
