import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonSpinner, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { UiService } from '../../core/ui.service';

const ACTIONS = [{ key: 'view', label: 'View' }, { key: 'create', label: 'Add' }, { key: 'edit', label: 'Edit' }, { key: 'delete', label: 'Delete' }];
const human = (k: string) => k.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/**
 * Role access – same rules as the website:
 *  /roles        School Admin: what TEACHER and PARENT logins of this school can open (only from what the admin has)
 *  /admin/roles  Super Admin: per school, what that school's SCHOOL ADMIN can open – or the platform default for teachers
 * Students are fixed (own records only).
 */
@Component({
  selector: 'app-roles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonSpinner],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>Roles & access</ion-title></ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        @if (!isSchool) {
          <div class="tq-section-title">School</div>
          <div class="chips fx-scroll">
            <button class="fx-chip" [class.on]="!schoolId()" (click)="pickSchool('')">Platform default</button>
            @for (s of schools(); track s._id) {
              <button class="fx-chip" [class.on]="schoolId() === s._id" (click)="pickSchool(s._id)">{{ s.name }}</button>
            }
          </div>
        }

        @if (!data()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else {
          <p class="hint">{{ intro() }}</p>

          <div class="roles">
            @for (r of data().roles; track r.key) {
              <button class="role tq-card" [class.on]="r.key === role()" [class.ro]="!r.editable" (click)="pickRole(r.key)">
                <span class="rt"><b>{{ r.label }}</b>@if (!r.editable) { <ion-icon name="lock-closed-outline" /> }</span>
                <small>{{ r.userCount }} login(s)</small>
              </button>
            }
          </div>

          @if (current(); as r) {
            <div class="state" [class.own]="customised()">
              <ion-icon [name]="customised() ? 'checkmark-circle' : 'information-circle-outline'" />
              <span>{{ r.description }}
                @if (!r.editable) { <b> Read only here.</b> }
                @else if (customised()) { <b> Custom setting in use.</b> } @else { <b> Using the default.</b> }</span>
            </div>
          }
          @if (isSchool && role() === 'TEACHER') {
            <a class="tq-card link" routerLink="/teacher-access"><ion-icon name="person-circle-outline" />
              <span><b>Set access for one teacher</b><small>Give a single teacher different access for an academic year</small></span><ion-icon name="chevron-forward-outline" /></a>
          }

          @for (m of data().modules; track m) {
            <div class="mod tq-card" [class.off]="!has(m, 'view')">
              <div class="mn">{{ human(m) }}</div>
              <div class="acts">
                @for (a of actions; track a.key) {
                  <button class="act" [class.on]="has(m, a.key)" [disabled]="!canToggle(m, a.key)" (click)="toggle(m, a.key)" [attr.aria-pressed]="has(m, a.key)"
                    [attr.aria-label]="human(m) + ' ' + a.label">
                    <ion-icon [name]="has(m, a.key) ? 'checkmark-circle' : allowed(m, a.key) ? 'ellipse-outline' : 'remove-outline'" />{{ a.label }}
                  </button>
                }
              </div>
            </div>
          } @empty {
            <div class="tq-card tq-pad">No modules in this plan.</div>
          }
          @if (current()?.editable) {
            <ion-button expand="block" class="tq-btn tq-btn-gradient save" (click)="save()" [disabled]="busy() || !dirty()">
              @if (busy()) { <ion-spinner name="crescent" /> } @else { Save {{ current()?.label }} access }
            </ion-button>
            <ion-button expand="block" fill="clear" (click)="reset()" [disabled]="busy()">Back to default</ion-button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .hint { font-size: 13.5px; color: var(--tq-muted); margin: 0 2px 12px; line-height: 1.45; }
    .chips { margin-bottom: 8px; }
    .roles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
    .role { padding: 10px 12px; display: flex; flex-direction: column; text-align: left; font: inherit; color: var(--tq-text); }
    .role .rt { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .role b { font-size: 14px; } .role small { font-size: 12px; color: var(--tq-muted); }
    .role ion-icon { color: #94a3b8; font-size: 15px; }
    .role.on { border-color: var(--tq-blue); box-shadow: 0 0 0 3px rgba(20, 71, 230, 0.12); }
    .state { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; margin-bottom: 12px; border-radius: 12px; background: #f1f5f9; color: #475569; font-size: 13px; line-height: 1.4; }
    .state ion-icon { font-size: 18px; flex: 0 0 18px; }
    .state.own { background: #e8f8ee; color: #166534; }
    .link { display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 12px; text-decoration: none; color: var(--tq-text); }
    .link > ion-icon:first-child { font-size: 26px; color: var(--tq-blue); }
    .link span { flex: 1; display: flex; flex-direction: column; } .link small { font-size: 12.5px; color: var(--tq-muted); }
    .mod { padding: 12px 14px; margin-bottom: 10px; }
    .mod.off .mn { color: #94a3b8; }
    .mn { font-weight: 700; font-size: 14.5px; margin-bottom: 8px; }
    .acts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .act { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 8px 2px; border-radius: 12px; border: 1.5px solid var(--tq-border); background: #fff;
      font: inherit; font-size: 12px; font-weight: 650; color: #64748b; }
    .act ion-icon { font-size: 19px; }
    .act.on { border-color: #1447e6; background: #eef3ff; color: #1447e6; }
    .act:disabled { opacity: 0.45; }
    .save { margin-top: 8px; }
  `,
})
export class RolesPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  private auth = inject(AuthService);
  protected isSchool = !inject(ActivatedRoute).snapshot.data['platform'];
  protected actions = ACTIONS;
  protected human = human;
  protected data = signal<any>(null);
  protected role = signal('TEACHER');
  protected draft = signal<Record<string, string[]>>({});
  protected busy = signal(false);
  protected dirty = signal(false);
  protected schools = signal<any[]>([]);
  protected schoolId = signal('');

  protected current = computed(() => (this.data()?.roles || []).find((r: any) => r.key === this.role()));
  protected customised = computed(() => {
    const d = this.data();
    if (!d) return false;
    return d.customisedBy && d.customisedBy[this.role()] !== undefined ? !!d.customisedBy[this.role()] : !!d.customised;
  });
  protected intro = computed(() => {
    if (this.isSchool) return 'Choose what Teacher and Parent logins of your school can open. Parents always see only their own child.';
    return this.schoolId() ? 'Choose which modules this school’s School Admin can use (within the school’s plan).'
      : 'Platform default for teachers in every school. A School Admin can change it for their own school.';
  });

  private base() {
    return this.isSchool ? '/school/roles' : '/admin/roles';
  }
  private q() {
    return !this.isSchool && this.schoolId() ? { schoolId: this.schoolId() } : undefined;
  }

  ionViewWillEnter() {
    if (!this.isSchool) this.api.get('/schools', { limit: 100 }).then((r) => this.schools.set(r.data.items || [])).catch(() => {});
    this.load();
  }

  async load() {
    try {
      const d = (await this.api.get(this.base(), this.q())).data;
      this.data.set(d);
      const editable = (d.roles || []).filter((r: any) => r.editable);
      if (!(d.roles || []).some((r: any) => r.key === this.role() && r.editable)) this.role.set(editable[0]?.key || d.roles?.[0]?.key || 'TEACHER');
      this.draft.set({ ...(d.matrix?.[this.role()] || {}) });
      this.dirty.set(false);
    } catch (e) {
      this.ui.error(e);
    }
  }

  async pickSchool(id: string) {
    if (this.dirty() && !(await this.ui.confirm('Discard changes?', 'You have unsaved changes.', 'Discard'))) return;
    this.schoolId.set(id);
    this.data.set(null);
    this.role.set(id ? 'SCHOOL_ADMIN' : 'TEACHER');
    this.load();
  }

  async pickRole(key: string) {
    if (key === this.role()) return;
    if (this.dirty() && !(await this.ui.confirm('Discard changes?', 'You have unsaved changes.', 'Discard'))) return;
    this.role.set(key);
    this.draft.set({ ...(this.data()?.matrix?.[key] || {}) });
    this.dirty.set(false);
  }

  has(m: string, a: string) {
    return (this.draft()[m] || []).includes(a);
  }
  /** Parents can never get more than "own child" allows (the ceiling from the server). */
  allowed(m: string, a: string) {
    if (this.role() !== 'PARENT') return true;
    const ceil = this.data()?.ceiling?.PARENT?.[m];
    return !ceil || ceil.includes(a);
  }
  canToggle(m: string, a: string) {
    return !!this.current()?.editable && this.allowed(m, a);
  }

  /** Add/Edit/Delete need View; removing View removes everything. */
  toggle(m: string, a: string) {
    if (!this.canToggle(m, a)) return;
    const cur = new Set(this.draft()[m] || []);
    if (cur.has(a)) {
      cur.delete(a);
      if (a === 'view') cur.clear();
    } else {
      cur.add(a);
      if (this.allowed(m, 'view')) cur.add('view');
    }
    this.draft.update((d) => ({ ...d, [m]: [...cur] }));
    this.dirty.set(true);
  }

  async save() {
    this.busy.set(true);
    try {
      await this.api.request(`${this.base()}/${this.role()}/permissions`, { method: 'PUT', body: { permissions: this.draft() }, query: this.q() });
      await this.ui.toast(`${this.current()?.label} access saved`, 'success');
      await this.load();
      if (this.isSchool) this.auth.loadModules();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  async reset() {
    if (!(await this.ui.confirm(`Reset ${this.current()?.label} access?`, 'The custom setting is removed and the default is used again.', 'Reset'))) return;
    this.busy.set(true);
    try {
      await this.api.request(`${this.base()}/${this.role()}/reset`, { method: 'POST', query: this.q() });
      await this.ui.toast('Back to default', 'success');
      await this.load();
      if (this.isSchool) this.auth.loadModules();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
