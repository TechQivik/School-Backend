import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonButtons, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonMenuButton, IonRefresher, IonRefresherContent, IonSearchbar,
  IonSegment, IonSegmentButton, IonSkeletonText, IonTitle, IonToggle, IonToolbar, ModalController,
} from '@ionic/angular';
import { StudentPickerComponent } from './student-picker.component';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { initials, roleLabel, tint } from '../../core/format';

/** School Admin: list and enable/disable the login accounts of teachers, parents and students. */
@Component({
  selector: 'app-users',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonSearchbar, IonSegment, IonSegmentButton,
    IonIcon, IonToggle, IonFab, IonFabButton, IonRefresher, IonRefresherContent, IonSkeletonText],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>User logins</ion-title>
      </ion-toolbar>
      <ion-toolbar class="tq-sub">
        <ion-searchbar class="tq-search" placeholder="Search by name or email" [debounce]="200" (ionInput)="q.set(($any($event.target).value || '').toLowerCase())" />
        <div class="seg">
          <ion-segment class="tq-segment" [value]="role()" (ionChange)="role.set($any($event.detail.value)); load()">
            <ion-segment-button value="TEACHER">Teachers</ion-segment-button>
            <ion-segment-button value="PARENT">Parents</ion-segment-button>
            <ion-segment-button value="STUDENT">Students</ion-segment-button>
          </ion-segment>
        </div>
      </ion-toolbar>
    </ion-header>

    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        @if (loading()) {
          @for (i of [1, 2, 3]; track i) {
            <div class="row tq-card"><ion-skeleton-text animated class="sk" /><div class="grow"><ion-skeleton-text animated style="width: 55%" /><ion-skeleton-text animated style="width: 75%" /></div></div>
          }
        } @else if (!shown().length) {
          <div class="tq-card tq-empty">
            <div class="ico"><ion-icon name="people-outline" /></div>
            <h3>{{ q() ? 'No matches' : 'No ' + plural() + ' yet' }}</h3>
            <p>{{ q() ? 'Try another search.' : 'Tap + to create a login so they can sign in to the app.' }}</p>
          </div>
        } @else {
          <div class="count">{{ shown().length }} {{ shown().length === 1 ? singular() : plural() }} · {{ activeCount() }} active</div>
          @for (u of shown(); track u._id) {
            <div class="row tq-card" [class.off]="u.isActive === false">
              <div class="tq-avatar" [style.background]="tone(u.name).bg" [style.color]="tone(u.name).fg">{{ ini(u.name) }}</div>
              <button type="button" class="grow info" (click)="openUser(u)">
                <div class="t">{{ u.name }}</div>
                <div class="st">{{ u.email }}{{ u.lastLoginAt ? ' · last sign-in ' + fmtDate(u.lastLoginAt) : '' }}</div>
                @if (role() !== 'TEACHER') {
                  @if (u.children?.length) {
                    <div class="kids"><ion-icon name="people-outline" /> {{ kidNames(u) }}</div>
                  } @else {
                    <div class="kids none"><ion-icon name="alert-circle-outline" /> Not linked to a student · tap to link</div>
                  }
                }
              </button>
              <ion-toggle [checked]="u.isActive !== false" (ionChange)="setActive(u, $event.detail.checked)" [attr.aria-label]="'Login enabled for ' + u.name" />
            </div>
          }
          <p class="hint">Tap a name to edit, reset the password{{ role() === 'TEACHER' ? '' : ', link children' }} or delete the login. Turn the switch off to block a user from signing in.</p>
        }
      </div>

      <ion-fab slot="fixed" vertical="bottom" horizontal="end">
        <ion-fab-button routerLink="/users/new" [queryParams]="{ role: role() }" aria-label="Create login"><ion-icon name="add-outline" /></ion-fab-button>
      </ion-fab>
    </ion-content>
  `,
  styles: `
    .seg { padding: 0 12px 10px; }
    .count { font-size: 13px; color: var(--tq-muted); font-weight: 600; margin: 2px 4px 10px; }
    .row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 10px; }
    .row.off { opacity: 0.55; }
    .grow { flex: 1; min-width: 0; }
    .t { font-weight: 650; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .st { font-size: 13px; color: var(--tq-muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .info { background: none; border: 0; padding: 0; text-align: left; font: inherit; color: inherit; }
    .kids { display: flex; align-items: center; gap: 5px; margin-top: 6px; font-size: 12.5px; font-weight: 600; color: var(--tq-blue); }
    .kids.none { color: #b45309; }
    .sk { width: 42px; height: 42px; border-radius: 12px; margin: 0; }
    .hint { text-align: center; font-size: 12px; color: #94a3b8; padding-bottom: 70px; }
  `,
})
export class UsersPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  private modals = inject(ModalController);
  protected role = signal<'TEACHER' | 'PARENT' | 'STUDENT'>('TEACHER');
  protected items = signal<any[]>([]);
  protected loading = signal(true);
  protected q = signal('');
  protected ini = initials;
  protected tone = tint;

  protected shown = computed(() => {
    const q = this.q();
    return this.items().filter((u) => !q || u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q));
  });
  protected activeCount = computed(() => this.shown().filter((u) => u.isActive !== false).length);
  protected singular = computed(() => roleLabel(this.role()).toLowerCase());
  protected plural = computed(() => this.singular() + 's');

  ionViewWillEnter() {
    this.load();
  }

  async load() {
    this.loading.set(true);
    try {
      const r = await this.api.get('/school/users', { role: this.role() });
      this.items.set((r.data.items || []).sort((a: any, b: any) => String(a.name).localeCompare(String(b.name))));
    } catch (e) {
      this.ui.error(e);
      this.items.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  async refresh(ev: CustomEvent) {
    await this.load();
    (ev.target as HTMLIonRefresherElement).complete();
  }

  protected kidNames(u: any) {
    return (u.children || []).map((c: any) => c.name).join(', ');
  }

  protected fmtDate = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

  /** Everything you can do with one login. */
  async openUser(u: any) {
    const opts: { text: string; value: string; role?: 'destructive' }[] = [];
    if (u.role === 'PARENT' || u.role === 'STUDENT') opts.push({ text: u.role === 'PARENT' ? 'Link / change children' : 'Link student record', value: 'children' });
    opts.push({ text: 'Edit name & email', value: 'edit' }, { text: 'Reset password', value: 'password' }, { text: 'Delete login', value: 'delete', role: 'destructive' });
    const a = await this.ui.choose(u.name, opts);
    if (a === 'children') return this.editChildren(u);
    try {
      if (a === 'edit') {
        const v = await this.ui.form(`Edit ${u.name}`, [{ name: 'name', label: 'Name *', value: u.name }, { name: 'email', label: 'Email *', type: 'email', value: u.email }]);
        if (!v) return;
        if (!v['name'] || !v['email']) return this.ui.toast('Name and email are required', 'danger');
        const r = await this.api.patch(`/school/users/${u._id}`, { name: v['name'], email: v['email'] });
        this.items.update((list) => list.map((x) => (x._id === u._id ? { ...x, name: r.data.user.name, email: r.data.user.email } : x)));
        await this.ui.toast('Login updated', 'success');
      } else if (a === 'password') {
        const v = await this.ui.form('Reset password', [{ name: 'p', label: 'New password (min 10 characters)', type: 'password' }], 'Reset', `Give the new password to ${u.name}.`);
        if (!v) return;
        if ((v['p'] || '').length < 10) return this.ui.toast('Password must be at least 10 characters', 'danger');
        await this.api.patch(`/school/users/${u._id}`, { newPassword: v['p'] });
        await this.ui.toast('Password changed', 'success');
      } else if (a === 'delete') {
        if (!(await this.ui.confirm(`Delete ${u.name}’s login?`, 'They can no longer sign in. Student / parent records stay, only the login is removed.', 'Delete'))) return;
        await this.api.delete(`/school/users/${u._id}`);
        this.items.update((list) => list.filter((x) => x._id !== u._id));
        await this.ui.toast('Login deleted', 'success');
      }
    } catch (e) {
      this.ui.error(e);
    }
  }

  /** Link or change the children of a parent login (or the student record of a student login). */
  async editChildren(u: any) {
    if (u.role !== 'PARENT' && u.role !== 'STUDENT') return;
    const m = await this.modals.create({
      component: StudentPickerComponent,
      componentProps: { title: u.role === 'PARENT' ? `Children of ${u.name}` : `Student record for ${u.name}`, multiple: u.role === 'PARENT', initial: u.children || [] },
    });
    await m.present();
    const { data, role } = await m.onWillDismiss();
    if (role !== 'confirm') return;
    try {
      const r = await this.api.put(`/school/users/${u._id}/children`, { studentIds: (data || []).map((s: any) => s._id) });
      this.items.update((list) => list.map((x) => (x._id === u._id ? { ...x, children: r.data.children } : x)));
      await this.ui.toast(r.data.children.length ? `Linked: ${r.data.children.map((c: any) => c.name).join(', ')}` : 'All links removed', 'success');
    } catch (e) {
      this.ui.error(e);
    }
  }

  async setActive(u: any, isActive: boolean) {
    try {
      await this.api.patch(`/school/users/${u._id}/active`, { isActive });
      this.items.update((list) => list.map((x) => (x._id === u._id ? { ...x, isActive } : x)));
      await this.ui.toast(isActive ? `${u.name} can sign in` : `${u.name} is blocked from signing in`, 'success');
    } catch (e) {
      this.ui.error(e);
      this.load();
    }
  }
}
