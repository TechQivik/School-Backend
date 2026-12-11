import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  ActionSheetController, IonButtons, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonMenuButton, IonRefresher, IonRefresherContent, IonSearchbar,
  IonSegment, IonSegmentButton, IonTitle, IonToolbar,
} from '@ionic/angular';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { chipClass, initials, tint } from '../../core/format';

@Component({
  selector: 'app-schools',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonFab, IonFabButton, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonSearchbar, IonSegment, IonSegmentButton, IonIcon,
    IonRefresher, IonRefresherContent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>Schools</ion-title>
      </ion-toolbar>
      <ion-toolbar class="tq-sub">
        <ion-searchbar class="tq-search" placeholder="Search schools" [debounce]="400" (ionInput)="q = $any($event.target).value || ''; load()" />
        <div class="seg">
          <ion-segment class="tq-segment" [value]="status()" (ionChange)="status.set($any($event.detail.value)); load()" [scrollable]="true">
            <ion-segment-button value="">All</ion-segment-button>
            <ion-segment-button value="ACTIVE">Active</ion-segment-button>
            <ion-segment-button value="PENDING">Pending</ion-segment-button>
            <ion-segment-button value="SUSPENDED">Suspended</ion-segment-button>
          </ion-segment>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        @for (s of items(); track s._id) {
          <button class="row tq-card" type="button" (click)="actions(s)">
            <div class="tq-avatar" [style.background]="tone(s.name).bg" [style.color]="tone(s.name).fg">{{ ini(s.name) }}</div>
            <div class="grow">
              <div class="t">{{ s.name }}</div>
              <div class="st">{{ s.code }}{{ s.city ? ' · ' + s.city : '' }}{{ s.email ? ' · ' + s.email : '' }}</div>
            </div>
            <span [class]="'tq-chip ' + chip(s.status)">{{ s.status }}</span>
          </button>
        } @empty {
          <div class="tq-card tq-empty"><div class="ico"><ion-icon name="business-outline" /></div><h3>No schools found</h3><p>Try another search or filter.</p></div>
        }
        @if (items().length) { <p class="hint">Tap a school to edit it, assign or renew a plan, or change its status.</p> }
      </div>
      <ion-fab slot="fixed" vertical="bottom" horizontal="end">
        <ion-fab-button routerLink="/admin/schools/new" aria-label="Add school"><ion-icon name="add-outline" /></ion-fab-button>
      </ion-fab>
    </ion-content>
  `,
  styles: `
    .seg { padding: 0 12px 10px; }
    .row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 10px; text-align: left; font: inherit; color: var(--tq-text); }
    .grow { flex: 1; min-width: 0; }
    .t { font-weight: 650; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .st { font-size: 13px; color: var(--tq-muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hint { text-align: center; font-size: 12px; color: #94a3b8; padding-bottom: 70px; }
  `,
})
export class SchoolsPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  private sheet = inject(ActionSheetController);
  protected items = signal<any[]>([]);
  protected status = signal('');
  protected q = '';
  protected chip = chipClass;
  protected ini = initials;
  protected tone = tint;

  ionViewWillEnter() {
    this.load();
  }

  async load() {
    const query = { search: this.q, status: this.status(), limit: 100 };
    const cached = this.api.peek('/schools', query);
    if (cached) this.items.set(cached.data.items);
    try {
      const r = await this.api.get('/schools', query);
      this.items.set(r.data.items);
    } catch (e) {
      this.ui.error(e);
    }
  }

  async refresh(ev: CustomEvent) {
    await this.load();
    (ev.target as HTMLIonRefresherElement).complete();
  }

  async actions(s: any) {
    const opts: { text: string; value: string; role?: 'destructive' }[] = [
      { text: 'Edit details', value: 'edit' },
      { text: 'Assign / renew plan', value: 'plan' },
    ];
    if (s.status !== 'ACTIVE') opts.push({ text: 'Activate', value: 'ACTIVE' });
    if (s.status !== 'PENDING') opts.push({ text: 'Mark as pending', value: 'PENDING' });
    if (s.status !== 'SUSPENDED') opts.push({ text: 'Suspend', value: 'SUSPENDED', role: 'destructive' });
    opts.push({ text: 'Delete school…', value: 'delete', role: 'destructive' });
    const a = await this.ui.choose(`${s.name} · ${s.status}`, opts);
    if (!a) return;
    try {
      if (a === 'edit') {
        const v = await this.ui.form(`Edit ${s.name}`, [
          { name: 'name', label: 'School name *', value: s.name }, { name: 'email', label: 'Email', type: 'email', value: s.email || '' },
          { name: 'phone', label: 'Phone', value: s.phone || '' }, { name: 'city', label: 'City', value: s.city || '' }, { name: 'state', label: 'State', value: s.state || '' },
        ], 'Save', `Code ${s.code} cannot be changed.`);
        if (!v) return;
        if (!v['name']) return this.ui.toast('School name is required', 'danger');
        await this.api.patch(`/schools/${s._id}`, v);
        await this.ui.toast('School updated', 'success');
      } else if (a === 'plan') {
        // A school can have only one active plan (same rule as the website): offer to cancel the running one first.
        const subs = (await this.api.get('/subscriptions', { status: 'ACTIVE' })).data.items || [];
        const running = subs.find((x: any) => String(x.schoolId?._id || x.schoolId) === String(s._id) && new Date(x.endDate) >= new Date());
        if (running) {
          const till = new Date(running.endDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
          const go = await this.ui.confirm('This school already has a plan',
            `${s.name} has an active ${running.planId?.name || ''} plan, valid till ${till}. To assign a new plan, the current one must be cancelled first. Cancel it now?`, 'Cancel current plan');
          if (!go) return;
          await this.api.post(`/subscriptions/${running._id}/cancel`, { reason: 'Replaced by a new plan' });
        }
        const plans = ((await this.api.get('/plans')).data.items || []).filter((p: any) => p.isActive !== false);
        if (!plans.length) return this.ui.toast('Create an active plan first', 'danger');
        const planId = await this.ui.choose('Choose a plan', plans.map((p: any) => ({ text: `${p.name} · ₹${p.price} / ${String(p.billingCycle || '').toLowerCase()}`, value: p._id })));
        if (!planId) return;
        const today = new Date().toISOString().slice(0, 10);
        const v = await this.ui.form('Plan dates', [{ name: 'startDate', label: 'Start date', type: 'date', value: today }, { name: 'endDate', label: 'End date (blank = one billing cycle)', type: 'date' }], 'Assign',
          'Any current plan of this school is replaced.');
        if (!v) return;
        const r = await this.api.post('/subscriptions/assign', { schoolId: s._id, planId, startDate: v['startDate'] || today, ...(v['endDate'] ? { endDate: v['endDate'] } : {}) });
        await this.ui.toast(r.message || 'Plan assigned', 'success');
      } else if (a === 'delete') {
        const v = await this.ui.form('Delete school permanently?', [{ name: 'code', label: `Type ${s.code} to confirm` }], 'Delete',
          `This removes ${s.name} and ALL its data (users, students, fees…). It cannot be undone.`);
        if (!v) return;
        if ((v['code'] || '').toUpperCase() !== String(s.code).toUpperCase()) return this.ui.toast('The code did not match. Nothing was deleted.', 'danger');
        const r = await this.api.request(`/schools/${s._id}`, { method: 'DELETE', body: { confirmCode: v['code'].toUpperCase() } });
        await this.ui.toast((r as any).message || 'School deleted', 'success');
      } else {
        await this.api.patch(`/schools/${s._id}/status`, { status: a });
        await this.ui.toast(`${s.name} is now ${a.toLowerCase()}`, 'success');
      }
      this.load();
    } catch (e) {
      this.ui.error(e);
    }
  }
}
