import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  IonButtons, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonInfiniteScroll, IonInfiniteScrollContent, IonMenuButton, IonRefresher, IonRefresherContent,
  IonSearchbar, IonSpinner, IonTitle, IonToolbar,
} from '@ionic/angular';
import { ActivatedRoute } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { UiService } from '../../core/ui.service';
import { initials, roleLabel, tint } from '../../core/format';

const ROLES = ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'];

/** Super Admin: every login on the platform – search, add, edit, reset password, block, delete. */
@Component({
  selector: 'app-admin-users',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonSearchbar, IonIcon, IonFab, IonFabButton, IonSpinner,
    IonRefresher, IonRefresherContent, IonInfiniteScroll, IonInfiniteScrollContent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>Admin users</ion-title></ion-toolbar>
      <ion-toolbar class="tq-toolbar sub">
        <ion-searchbar placeholder="Search name or email" [debounce]="350" (ionInput)="search($event.detail.value || '')" />
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="load(true).then(() => $any($event.target).complete())"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        <div class="filters fx-scroll">
          @for (r of roleFilters; track r) {
            <button class="fx-chip" [class.on]="role() === r" (click)="setRole(r)">{{ r ? roleName(r) : 'All' }}{{ r && counts()[r] !== undefined ? ' · ' + counts()[r] : '' }}</button>
          }
        </div>
        @if (loading() && !items().length) { <div class="tq-empty"><ion-spinner /></div> }
        @for (u of items(); track u._id) {
          <button class="row tq-card" [class.off]="u.isActive === false" (click)="open(u)">
            <span class="tq-avatar" [style.background]="tone(u.name).bg" [style.color]="tone(u.name).fg">{{ ini(u.name) }}</span>
            <span class="grow"><b>{{ u.name }}{{ u._id === meId() ? ' (you)' : '' }}</b><small>{{ u.email }}</small>
              <small>{{ roleName(u.role) }}{{ u.schoolId?.name ? ' · ' + u.schoolId.name : '' }}</small></span>
            @if (u.isActive === false) { <span class="tq-chip off">Blocked</span> }
          </button>
        } @empty {
          @if (!loading()) { <div class="tq-card tq-empty"><h3>No users found</h3></div> }
        }
        <ion-infinite-scroll [disabled]="items().length >= total()" (ionInfinite)="more($event)"><ion-infinite-scroll-content /></ion-infinite-scroll>
      </div>
      <ion-fab slot="fixed" vertical="bottom" horizontal="end">
        <ion-fab-button (click)="add()" aria-label="Add user"><ion-icon name="person-add-outline" /></ion-fab-button>
      </ion-fab>
    </ion-content>
  `,
  styles: `
    .sub { --min-height: 52px; }
    .filters { margin-bottom: 12px; }
    .row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 10px; text-align: left; font: inherit; color: var(--tq-text); }
    .row.off { opacity: 0.6; }
    .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .grow small { font-size: 12.5px; color: var(--tq-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tq-chip.off { background: #fdecec; color: #dc2626; }
  `,
})
export class AdminUsersPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  private auth = inject(AuthService);
  protected meId = computed(() => this.auth.user()?.id);
  protected ini = initials;
  protected tone = tint;
  protected roleName = roleLabel;
  protected roleFilters = ['', ...ROLES];
  protected items = signal<any[]>([]);
  protected total = signal(0);
  protected counts = signal<Record<string, number>>({});
  protected role = signal('');
  protected loading = signal(true);
  private q = '';
  private page = 1;

  private route = inject(ActivatedRoute);
  ionViewWillEnter() {
    this.load(true);
    if (this.route.snapshot.queryParamMap.get('add')) setTimeout(() => this.add(), 300);
  }
  async load(reset: boolean) {
    if (reset) this.page = 1;
    this.loading.set(true);
    try {
      const r = (await this.api.get('/admin/users', { role: this.role(), search: this.q, page: this.page, limit: 20 })).data;
      this.items.set(reset ? r.items : [...this.items(), ...r.items]);
      this.total.set(r.pagination.total);
      this.counts.set(r.roleCounts || {});
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.loading.set(false);
    }
  }
  async more(ev: CustomEvent) {
    this.page++;
    await this.load(false);
    (ev.target as HTMLIonInfiniteScrollElement).complete();
  }
  search(v: string) {
    this.q = v;
    this.load(true);
  }
  setRole(r: string) {
    this.role.set(r);
    this.load(true);
  }

  async add() {
    const role = await this.ui.choose('New login for…', ROLES.map((r) => ({ text: roleLabel(r as any), value: r })));
    if (!role) return;
    let schoolId: string | null = null;
    if (role !== 'SUPER_ADMIN') {
      const schools = (await this.api.get('/schools', { limit: 100 }).catch(() => null))?.data?.items || [];
      if (!schools.length) return this.ui.toast('Create a school first', 'danger');
      schoolId = await this.ui.choose('Which school?', schools.map((s: any) => ({ text: `${s.name} (${s.code})`, value: s._id })));
      if (!schoolId) return;
    }
    const v = await this.ui.form(`New ${roleLabel(role as any)}`, [
      { name: 'name', label: 'Full name *' }, { name: 'email', label: 'Email *', type: 'email' }, { name: 'password', label: 'Password (min 10 characters) *', type: 'password' },
    ], 'Create');
    if (!v) return;
    if (!v['name'] || !v['email']) return this.ui.toast('Name and email are required', 'danger');
    if ((v['password'] || '').length < 10) return this.ui.toast('Password must be at least 10 characters', 'danger');
    try {
      await this.api.post('/admin/users', { ...v, role, ...(schoolId ? { schoolId } : {}) });
      await this.ui.toast('User created', 'success');
      this.load(true);
    } catch (e) {
      this.ui.error(e);
    }
  }

  async open(u: any) {
    const self = u._id === this.meId();
    const opts: { text: string; value: string; role?: 'destructive' }[] = [{ text: 'Edit name & email', value: 'edit' }, { text: 'Reset password', value: 'password' }];
    if (!self) {
      opts.push({ text: u.isActive === false ? 'Unblock (allow sign-in)' : 'Block sign-in', value: 'toggle' });
      if (u.role !== 'SUPER_ADMIN' && u.schoolId) opts.push({ text: 'Change role', value: 'role' });
      opts.push({ text: 'Delete user', value: 'delete', role: 'destructive' });
    }
    const a = await this.ui.choose(`${u.name} · ${roleLabel(u.role)}`, opts);
    if (!a) return;
    try {
      let body: any = null;
      if (a === 'edit') {
        const v = await this.ui.form(`Edit ${u.name}`, [{ name: 'name', label: 'Full name *', value: u.name }, { name: 'email', label: 'Email *', type: 'email', value: u.email }]);
        if (!v) return;
        if (!v['name'] || !v['email']) return this.ui.toast('Name and email are required', 'danger');
        body = v;
      } else if (a === 'password') {
        const v = await this.ui.form('Reset password', [{ name: 'p', label: 'New password (min 10 characters)', type: 'password' }], 'Reset');
        if (!v) return;
        if ((v['p'] || '').length < 10) return this.ui.toast('Password must be at least 10 characters', 'danger');
        body = { newPassword: v['p'] };
      } else if (a === 'toggle') {
        body = { isActive: u.isActive === false };
      } else if (a === 'role') {
        const role = await this.ui.choose('New role', ROLES.filter((r) => r !== u.role && r !== 'SUPER_ADMIN').map((r) => ({ text: roleLabel(r as any), value: r })));
        if (!role) return;
        body = { role };
      } else if (a === 'delete') {
        if (!(await this.ui.confirm(`Delete ${u.name}?`, 'The login is removed. Linked student / parent records stay.', 'Delete'))) return;
        await this.api.delete(`/admin/users/${u._id}`);
        await this.ui.toast('User deleted', 'success');
        return this.load(true);
      }
      await this.api.patch(`/admin/users/${u._id}`, body);
      if (self && body?.name) this.auth.patchUser({ name: body.name, email: body.email });
      await this.ui.toast('Saved', 'success');
      this.load(true);
    } catch (e) {
      this.ui.error(e);
    }
  }
}
