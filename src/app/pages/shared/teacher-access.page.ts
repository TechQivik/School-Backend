import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonSpinner, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { initials, tint } from '../../core/format';

const ACTIONS = [{ key: 'view', label: 'View' }, { key: 'create', label: 'Add' }, { key: 'edit', label: 'Edit' }, { key: 'delete', label: 'Delete' }];
const human = (k: string) => k.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/**
 * Teacher access (same as the website): School -> Academic year -> Teacher -> modules / actions.
 * A teacher with a personal setting for the CURRENT academic year gets exactly that; others follow the Teacher role.
 *  /teacher-access        School Admin (own school)
 *  /admin/teacher-access  Super Admin (pick a school first)
 */
@Component({
  selector: 'app-teacher-access',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonSpinner],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start">
          @if (teacher()) { <ion-button (click)="closeTeacher()" aria-label="Back to teachers"><ion-icon slot="icon-only" name="chevron-back-outline" /></ion-button> }
          @else { <ion-menu-button /> }
        </ion-buttons>
        <ion-title>{{ teacher() ? teacher()!.name : 'Teacher access' }}</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        @if (!isSchool && !teacher()) {
          <div class="tq-section-title">School</div>
          <div class="fx-scroll chips">
            @for (s of schools(); track s._id) { <button class="fx-chip" [class.on]="schoolId() === s._id" (click)="pickSchool(s._id)">{{ s.name }}</button> }
          </div>
        }

        @if (!isSchool && !schoolId()) {
          <div class="tq-card tq-pad muted">Choose a school to set its teachers’ access.</div>
        } @else if (!ctx()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else if (!teacher()) {
          <!-- list -->
          <div class="tq-section-title">Academic year</div>
          @if (!ctx().years.length) {
            <div class="tq-card tq-pad muted">No academic years yet. Add one first (Academic years).</div>
          } @else {
            <div class="fx-scroll chips">
              @for (y of ctx().years; track y._id) { <button class="fx-chip" [class.on]="yearId() === y._id" (click)="yearId.set(y._id)">{{ y.name }}{{ y.isCurrent ? ' • current' : '' }}</button> }
            </div>
          }
          <p class="hint">Tap a teacher to give them their own access for {{ yearName() }}. Teachers without their own setting follow the Teacher role.</p>
          <div class="tq-section-title">Teachers <span class="count">{{ ctx().teachers.length }}</span></div>
          @for (t of ctx().teachers; track t._id) {
            <button class="row tq-card" (click)="openTeacher(t)" [disabled]="!yearId()">
              <span class="tq-avatar" [style.background]="tone(t.name).bg" [style.color]="tone(t.name).fg">{{ ini(t.name) }}</span>
              <span class="grow"><b>{{ t.name }}</b><small>{{ t.email }}</small></span>
              @if (isCustom(t._id)) { <span class="tq-chip own">Own access</span> } @else { <span class="tq-chip">Role default</span> }
              @if (t.isActive === false) { <span class="tq-chip off">Blocked</span> }
            </button>
          } @empty {
            <div class="tq-card tq-pad muted">No teacher logins yet.</div>
          }
          <ion-button expand="block" fill="outline" class="tq-btn add" (click)="addLogin()"><ion-icon slot="start" name="person-add-outline" /> Add teacher login</ion-button>
        } @else {
          <!-- editor -->
          <div class="state" [class.own]="custom()">
            <ion-icon [name]="custom() ? 'checkmark-circle' : 'information-circle-outline'" />
            <span>{{ yearName() }} · {{ custom() ? 'Own access in use for this teacher.' : 'Following the Teacher role. Saving creates this teacher’s own access.' }}</span>
          </div>
          @if (!matrix()) { <div class="tq-empty"><ion-spinner /></div> }
          @else {
            @for (m of ctx().modules; track m) {
              <div class="mod tq-card" [class.off]="!has(m, 'view')">
                <div class="mn">{{ human(m) }}</div>
                <div class="acts">
                  @for (a of actions; track a.key) {
                    <button class="act" [class.on]="has(m, a.key)" (click)="toggle(m, a.key)" [attr.aria-pressed]="has(m, a.key)" [attr.aria-label]="human(m) + ' ' + a.label">
                      <ion-icon [name]="has(m, a.key) ? 'checkmark-circle' : 'ellipse-outline'" />{{ a.label }}
                    </button>
                  }
                </div>
              </div>
            }
            <ion-button expand="block" class="tq-btn tq-btn-gradient save" (click)="save()" [disabled]="busy() || !dirty()">
              @if (busy()) { <ion-spinner name="crescent" /> } @else { Save access }
            </ion-button>
            @if (custom()) { <ion-button expand="block" fill="clear" (click)="reset()" [disabled]="busy()">Remove own access (use Teacher role)</ion-button> }
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .chips { margin-bottom: 8px; }
    .hint { font-size: 13px; color: var(--tq-muted); margin: 4px 2px 6px; line-height: 1.45; }
    .muted { color: var(--tq-muted); font-size: 14px; }
    .count { font-size: 12px; font-weight: 700; color: var(--tq-muted); margin-left: 4px; }
    .row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 10px; text-align: left; font: inherit; color: var(--tq-text); }
    .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; } .grow small { font-size: 12.5px; color: var(--tq-muted); overflow: hidden; text-overflow: ellipsis; }
    .tq-chip.own { background: #e8f8ee; color: #15803d; } .tq-chip.off { background: #fdecec; color: #dc2626; }
    .add { margin-top: 6px; }
    .state { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; margin-bottom: 12px; border-radius: 12px; background: #f1f5f9; color: #475569; font-size: 13px; line-height: 1.4; }
    .state.own { background: #e8f8ee; color: #166534; } .state ion-icon { font-size: 18px; flex: 0 0 18px; }
    .mod { padding: 12px 14px; margin-bottom: 10px; } .mod.off .mn { color: #94a3b8; }
    .mn { font-weight: 700; font-size: 14.5px; margin-bottom: 8px; }
    .acts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .act { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 8px 2px; border-radius: 12px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-size: 12px; font-weight: 650; color: #64748b; }
    .act ion-icon { font-size: 19px; } .act.on { border-color: #1447e6; background: #eef3ff; color: #1447e6; }
    .save { margin-top: 8px; }
  `,
})
export class TeacherAccessPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  protected isSchool = !inject(ActivatedRoute).snapshot.data['platform'];
  protected actions = ACTIONS;
  protected human = human;
  protected ini = initials;
  protected tone = tint;
  protected schools = signal<any[]>([]);
  protected schoolId = signal('');
  protected ctx = signal<any>(null);
  protected yearId = signal('');
  protected teacher = signal<any>(null);
  protected matrix = signal<Record<string, string[]> | null>(null);
  protected custom = signal(false);
  protected dirty = signal(false);
  protected busy = signal(false);
  protected yearName = computed(() => this.ctx()?.years?.find((y: any) => y._id === this.yearId())?.name || 'this year');

  private base() {
    return this.isSchool ? '/school/teacher-access' : `/admin/schools/${this.schoolId()}/teacher-access`;
  }

  ionViewWillEnter() {
    if (this.isSchool) this.loadCtx();
    else this.api.get('/schools', { limit: 100 }).then((r) => this.schools.set(r.data.items || [])).catch((e) => this.ui.error(e));
  }

  pickSchool(id: string) {
    this.schoolId.set(id);
    this.ctx.set(null);
    this.teacher.set(null);
    this.loadCtx();
  }

  async loadCtx() {
    try {
      const d = (await this.api.get(this.base())).data;
      this.ctx.set(d);
      if (!d.years.some((y: any) => y._id === this.yearId())) this.yearId.set((d.years.find((y: any) => y.isCurrent) || d.years[0])?._id || '');
    } catch (e) {
      this.ui.error(e);
    }
  }

  isCustom(userId: string) {
    return (this.ctx()?.custom || []).some((c: any) => String(c.userId) === String(userId) && String(c.academicYearId) === String(this.yearId()));
  }

  async openTeacher(t: any) {
    this.teacher.set(t);
    this.matrix.set(null);
    this.dirty.set(false);
    try {
      const d = (await this.api.get(`${this.base()}/${t._id}`, { academicYearId: this.yearId() })).data;
      this.matrix.set({ ...(d.matrix || {}) });
      this.custom.set(!!d.custom);
    } catch (e) {
      this.ui.error(e);
      this.teacher.set(null);
    }
  }

  async closeTeacher() {
    if (this.dirty() && !(await this.ui.confirm('Discard changes?', 'You have unsaved changes for this teacher.', 'Discard'))) return;
    this.teacher.set(null);
    this.loadCtx();
  }

  has(m: string, a: string) {
    return (this.matrix()?.[m] || []).includes(a);
  }
  toggle(m: string, a: string) {
    const cur = new Set(this.matrix()?.[m] || []);
    if (cur.has(a)) {
      cur.delete(a);
      if (a === 'view') cur.clear();
    } else {
      cur.add(a);
      cur.add('view');
    }
    this.matrix.update((x) => ({ ...(x || {}), [m]: [...cur] }));
    this.dirty.set(true);
  }

  async save() {
    this.busy.set(true);
    try {
      const r = await this.api.put(`${this.base()}/${this.teacher()._id}`, { academicYearId: this.yearId(), permissions: this.matrix() });
      await this.ui.toast(r.message || 'Access saved', 'success');
      this.custom.set(true);
      this.dirty.set(false);
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  async reset() {
    if (!(await this.ui.confirm('Remove own access?', 'This teacher will follow the Teacher role setting again.', 'Remove'))) return;
    this.busy.set(true);
    try {
      const r = await this.api.request(`${this.base()}/${this.teacher()._id}/reset`, { method: 'POST', query: { academicYearId: this.yearId() } });
      await this.ui.toast((r as any).message || 'Removed', 'success');
      await this.openTeacher(this.teacher());
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  async addLogin() {
    const v = await this.ui.form('Add teacher login', [
      { name: 'name', label: 'Full name *' }, { name: 'email', label: 'Email *', type: 'email' }, { name: 'password', label: 'Password (min 10 characters) *', type: 'password' },
    ], 'Create', 'If a teacher record has the same email, it is linked automatically.');
    if (!v) return;
    if (!v['name'] || !v['email']) return this.ui.toast('Name and email are required', 'danger');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v['email'])) return this.ui.toast('Enter a valid email', 'danger');
    if ((v['password'] || '').length < 10) return this.ui.toast('Password must be at least 10 characters', 'danger');
    try {
      await this.api.post(`${this.base()}/logins`, v);
      await this.ui.toast('Teacher login created', 'success');
      this.loadCtx();
    } catch (e) {
      this.ui.error(e);
    }
  }
}
