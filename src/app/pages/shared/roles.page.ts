import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonSpinner, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { UiService } from '../../core/ui.service';

const ACTIONS = [{ key: 'view', label: 'View' }, { key: 'create', label: 'Add' }, { key: 'edit', label: 'Edit' }, { key: 'delete', label: 'Delete' }];
const human = (k: string) => k.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/**
 * Teacher permissions. Used by both portals:
 *  /roles        School Admin – this school only (overrides the platform default)
 *  /admin/roles  Super Admin  – platform default for every school
 * Parent and Student access is fixed by the server (own child only).
 */
@Component({
  selector: 'app-roles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonSpinner],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>Teacher permissions</ion-title></ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        @if (!data()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else {
          <p class="hint">{{ isSchool ? 'Choose what teacher logins can do in your school.' : 'Default for every school. A School Admin can change it for their own school.' }}
            Parents and students always see only their own child’s data.</p>
          <div class="roles fx-scroll">
            @for (r of data().roles; track r.key) {
              <div class="role tq-card" [class.on]="r.key === 'TEACHER'">
                <b>{{ r.label }}</b><small>{{ r.userCount }} user(s){{ r.locked ? ' · fixed' : ' · editable' }}</small>
              </div>
            }
          </div>
          @if (isSchool) {
            <div class="state" [class.own]="data().customised">
              <ion-icon [name]="data().customised ? 'checkmark-circle' : 'information-circle-outline'" />
              {{ data().customised ? 'Using your school’s own settings.' : 'Using the platform default. Save a change to make settings just for your school.' }}
            </div>
          }
          @for (m of modules(); track m) {
            <div class="mod tq-card">
              <div class="mn">{{ human(m) }}</div>
              <div class="acts">
                @for (a of actions; track a.key) {
                  <button class="act" [class.on]="has(m, a.key)" (click)="toggle(m, a.key)" [attr.aria-pressed]="has(m, a.key)">
                    <ion-icon [name]="has(m, a.key) ? 'checkmark-circle' : 'ellipse-outline'" />{{ a.label }}
                  </button>
                }
              </div>
            </div>
          }
          <ion-button expand="block" class="tq-btn tq-btn-gradient save" (click)="save()" [disabled]="busy() || !dirty()">
            @if (busy()) { <ion-spinner name="crescent" /> } @else { Save permissions }
          </ion-button>
          <ion-button expand="block" fill="clear" (click)="reset()">{{ isSchool ? 'Use platform default' : 'Reset to built-in defaults' }}</ion-button>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .hint { font-size: 13.5px; color: var(--tq-muted); margin: 0 2px 12px; line-height: 1.45; }
    .roles { margin-bottom: 12px; }
    .role { flex: 0 0 auto; padding: 10px 12px; display: flex; flex-direction: column; min-width: 120px; }
    .role b { font-size: 14px; } .role small { font-size: 12px; color: var(--tq-muted); }
    .role.on { border-color: var(--tq-blue); box-shadow: 0 0 0 3px rgba(20, 71, 230, 0.12); }
    .state { display: flex; gap: 8px; align-items: center; padding: 10px 12px; margin-bottom: 12px; border-radius: 12px; background: #f1f5f9; color: #475569; font-size: 13px; }
    .state.own { background: #e8f8ee; color: #166534; }
    .mod { padding: 12px 14px; margin-bottom: 10px; }
    .mn { font-weight: 700; font-size: 14.5px; margin-bottom: 8px; }
    .acts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .act { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 8px 2px; border-radius: 12px; border: 1.5px solid var(--tq-border); background: #fff;
      font: inherit; font-size: 12px; font-weight: 650; color: #64748b; }
    .act ion-icon { font-size: 19px; }
    .act.on { border-color: #1447e6; background: #eef3ff; color: #1447e6; }
    .save { margin-top: 8px; }
  `,
})
export class RolesPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  private auth = inject(AuthService);
  protected isSchool = !inject(ActivatedRoute).snapshot.data['platform'];
  private base = this.isSchool ? '/school' : '/admin';
  protected actions = ACTIONS;
  protected human = human;
  protected data = signal<any>(null);
  protected draft = signal<Record<string, string[]>>({});
  protected busy = signal(false);
  protected dirty = signal(false);
  /** School Admin sees only modules in the school's plan. */
  protected modules = computed<string[]>(() => {
    const all: string[] = this.data()?.modules || [];
    const plan = this.auth.modules();
    return this.isSchool && plan.size ? all.filter((m) => plan.has(m)) : all;
  });

  ionViewWillEnter() {
    this.load();
  }
  async load() {
    try {
      const d = (await this.api.get(`${this.base}/roles`)).data;
      this.data.set(d);
      this.draft.set({ ...(d.matrix?.TEACHER || {}) });
      this.dirty.set(false);
    } catch (e) {
      this.ui.error(e);
    }
  }
  has(m: string, a: string) {
    return (this.draft()[m] || []).includes(a);
  }
  /** Add/Edit/Delete need View; removing View removes everything. */
  toggle(m: string, a: string) {
    const cur = new Set(this.draft()[m] || []);
    if (cur.has(a)) {
      cur.delete(a);
      if (a === 'view') cur.clear();
    } else {
      cur.add(a);
      cur.add('view');
    }
    this.draft.update((d) => ({ ...d, [m]: [...cur] }));
    this.dirty.set(true);
  }
  async save() {
    this.busy.set(true);
    try {
      await this.api.put(`${this.base}/roles/TEACHER/permissions`, { permissions: this.draft() });
      await this.ui.toast(this.isSchool ? 'Saved for your school' : 'Saved. Applies to every school without its own settings.', 'success');
      await this.load();
      if (this.isSchool) this.auth.loadModules();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
  async reset() {
    if (!(await this.ui.confirm(this.isSchool ? 'Use platform default?' : 'Reset teacher permissions?', this.isSchool ? 'Your school’s own settings will be removed.' : 'Back to the built-in defaults.', 'Reset'))) return;
    try {
      await this.api.post(`${this.base}/roles/TEACHER/reset`);
      await this.ui.toast('Reset done', 'success');
      this.load();
    } catch (e) {
      this.ui.error(e);
    }
  }
}
