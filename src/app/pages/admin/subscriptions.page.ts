import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonRefresher, IonRefresherContent, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { formatValue } from '../../core/modules';
import { chipClass, initials, tint } from '../../core/format';

@Component({
  selector: 'app-subscriptions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonIcon, IonRefresher, IonRefresherContent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>Subscriptions</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        <div class="filters fx-scroll">
          @for (f of filters; track f) {
            <button class="fx-chip" [class.on]="status() === f" (click)="setStatus(f)">{{ f === '' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase() }}{{ f && counts()[f] !== undefined ? ' · ' + counts()[f] : '' }}</button>
          }
        </div>
        @for (s of items(); track s._id) {
          <button class="row tq-card" (click)="open(s)">
            <div class="tq-avatar" [style.background]="tone(s.schoolId?.name || 'S').bg" [style.color]="tone(s.schoolId?.name || 'S').fg">{{ ini(s.schoolId?.name) }}</div>
            <div class="grow">
              <div class="t">{{ s.schoolId?.name || 'School' }}</div>
              <div class="st"><b>{{ s.planId?.name || 'Plan' }}</b> · {{ fmt(s.startDate) }} → {{ fmt(s.endDate) }}</div>
              @if (s.status === 'ACTIVE' && s.daysLeft !== null && s.daysLeft !== undefined) { <div class="st">{{ s.daysLeft }} days left · ₹{{ s.amount }}</div> }
              @if (s.cancelReason) { <div class="st why">Cancelled: {{ s.cancelReason }}</div> }
            </div>
            <span [class]="'tq-chip ' + chip(s.status)">{{ s.status }}</span>
          </button>
        } @empty {
          <div class="tq-card tq-empty"><div class="ico"><ion-icon name="card-outline" /></div><h3>No subscriptions yet</h3><p>Assign a plan from Schools → tap a school → Assign / renew plan.</p></div>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 10px; text-align: left; font: inherit; color: var(--tq-text); }
    .filters { margin-bottom: 12px; }
    .why { color: #b45309; }
    .grow { flex: 1; min-width: 0; }
    .t { font-weight: 650; font-size: 15px; }
    .st { font-size: 13px; color: var(--tq-muted); margin-top: 3px; }
    .st b { color: var(--tq-blue); font-weight: 600; }
  `,
})
export class SubscriptionsPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  protected items = signal<any[]>([]);
  protected counts = signal<Record<string, number>>({});
  protected status = signal('');
  protected filters = ['', 'ACTIVE', 'PENDING', 'EXPIRED', 'CANCELLED'];
  protected fmt = formatValue;
  protected chip = chipClass;
  protected ini = initials;
  protected tone = tint;

  ionViewWillEnter() {
    this.load();
  }

  async load() {
    try {
      const r = (await this.api.get('/subscriptions', { status: this.status() })).data;
      this.items.set(r.items);
      this.counts.set(r.counts || {});
    } catch (e) {
      this.ui.error(e);
    }
  }

  setStatus(f: string) {
    this.status.set(f);
    this.load();
  }

  async open(s: any) {
    const opts: { text: string; value: string; role?: 'destructive' }[] = [{ text: 'Change end date / amount', value: 'edit' }];
    if (s.status === 'ACTIVE' || s.status === 'PENDING') opts.push({ text: 'Cancel subscription', value: 'cancel', role: 'destructive' });
    if (s.status === 'CANCELLED' || (s.status === 'EXPIRED' && s.endedReason !== 'RENEWED')) opts.push({ text: 'Reactivate', value: 'reactivate' });
    opts.push({ text: 'Delete record', value: 'delete', role: 'destructive' });
    const a = await this.ui.choose(`${s.schoolId?.name || 'School'} · ${s.planId?.name || ''}`, opts);
    if (!a) return;
    try {
      let r: any;
      if (a === 'edit') {
        const v = await this.ui.form('Edit subscription', [
          { name: 'endDate', label: 'End date', type: 'date', value: String(s.endDate || '').slice(0, 10) },
          { name: 'amount', label: 'Amount (₹)', type: 'number', value: s.amount ?? '' },
        ]);
        if (!v) return;
        r = await this.api.patch(`/subscriptions/${s._id}`, { ...(v['endDate'] ? { endDate: v['endDate'] } : {}), ...(v['amount'] !== '' ? { amount: Number(v['amount']) } : {}) });
      } else if (a === 'cancel') {
        const v = await this.ui.form('Cancel subscription?', [{ name: 'reason', label: 'Reason (optional)' }], 'Cancel plan', 'The school will not be able to sign in until a new plan is assigned.');
        if (!v) return;
        r = await this.api.post(`/subscriptions/${s._id}/cancel`, { reason: v['reason'] });
      } else if (a === 'reactivate') {
        r = await this.api.post(`/subscriptions/${s._id}/reactivate`);
      } else if (a === 'delete') {
        if (!(await this.ui.confirm('Delete this subscription record?', 'If it is the live one, the previous plan comes back when still within its dates.', 'Delete'))) return;
        r = await this.api.delete(`/subscriptions/${s._id}`);
      }
      await this.ui.toast(r?.message || 'Saved', 'success');
      this.load();
    } catch (e) {
      this.ui.error(e);
    }
  }

  async refresh(ev: CustomEvent) {
    await this.load();
    (ev.target as HTMLIonRefresherElement).complete();
  }
}
