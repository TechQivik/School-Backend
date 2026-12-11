import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  IonButtons, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonMenuButton, IonRefresher, IonRefresherContent, IonSpinner, IonTitle, IonToolbar,
} from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { initials, tint } from '../../core/format';

/** School Admin: campuses of the school (needs the Multi-branch module to add more). */
@Component({
  selector: 'app-branches',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonIcon, IonFab, IonFabButton, IonSpinner, IonRefresher, IonRefresherContent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>Branches</ion-title></ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="load().then(() => $any($event.target).complete())"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        <p class="hint">One school, many campuses. Tap a branch to edit, switch it off or delete it.</p>
        @if (loading()) { <div class="tq-empty"><ion-spinner /></div> }
        @for (b of items(); track b._id) {
          <button class="row tq-card" (click)="open(b)">
            <span class="tq-avatar" [style.background]="tone(b.name).bg" [style.color]="tone(b.name).fg">{{ ini(b.name) }}</span>
            <span class="grow"><b>{{ b.name }}</b><small>{{ b.code }}{{ b.city ? ' · ' + b.city : '' }}</small></span>
            @if (b.isMain) { <span class="tq-chip">Main</span> }
            <span [class]="'tq-chip ' + (b.isActive === false ? 'off' : 'on')">{{ b.isActive === false ? 'Inactive' : 'Active' }}</span>
          </button>
        }
      </div>
      <ion-fab slot="fixed" vertical="bottom" horizontal="end">
        <ion-fab-button (click)="add()" aria-label="Add branch"><ion-icon name="add-outline" /></ion-fab-button>
      </ion-fab>
    </ion-content>
  `,
  styles: `
    .hint { font-size: 13.5px; color: var(--tq-muted); margin: 0 2px 12px; }
    .row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 10px; text-align: left; font: inherit; color: var(--tq-text); }
    .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .grow small { font-size: 12.5px; color: var(--tq-muted); }
    .tq-chip.on { background: #e8f8ee; color: #15803d; } .tq-chip.off { background: #f1f5f9; color: #64748b; }
  `,
})
export class BranchesPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  protected items = signal<any[]>([]);
  protected loading = signal(true);
  protected ini = initials;
  protected tone = tint;

  ionViewWillEnter() {
    this.load();
  }
  async load() {
    try {
      this.items.set((await this.api.get('/branches')).data.items || []);
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  async add() {
    const v = await this.ui.form('Add branch', [
      { name: 'name', label: 'Branch name *' }, { name: 'code', label: 'Branch code *' }, { name: 'city', label: 'City' }, { name: 'address', label: 'Address' },
    ]);
    if (!v) return;
    if (!v['name'] || !v['code']) return this.ui.toast('Branch name and code are required', 'danger');
    try {
      await this.api.post('/school/branches', v);
      await this.ui.toast('Branch created', 'success');
      this.load();
    } catch (e) {
      this.ui.error(e);
    }
  }

  async open(b: any) {
    const opts: { text: string; value: string; role?: 'destructive' }[] = [{ text: 'Edit', value: 'edit' }];
    if (!b.isMain) opts.push({ text: b.isActive === false ? 'Activate' : 'Deactivate', value: 'toggle' }, { text: 'Delete', value: 'delete', role: 'destructive' });
    const a = await this.ui.choose(b.name, opts);
    try {
      if (a === 'edit') {
        const v = await this.ui.form(`Edit ${b.name}`, [{ name: 'name', label: 'Branch name *', value: b.name }, { name: 'city', label: 'City', value: b.city || '' }, { name: 'address', label: 'Address', value: b.address || '' }], 'Save', `Code ${b.code} cannot be changed.`);
        if (!v) return;
        if (!v['name']) return this.ui.toast('Branch name is required', 'danger');
        await this.api.patch(`/branches/${b._id}`, v);
        await this.ui.toast('Branch updated', 'success');
      } else if (a === 'toggle') {
        await this.api.patch(`/branches/${b._id}`, { isActive: b.isActive === false });
        await this.ui.toast(b.isActive === false ? 'Branch activated' : 'Branch deactivated', 'success');
      } else if (a === 'delete') {
        if (!(await this.ui.confirm(`Delete ${b.name}?`, 'Only possible when the branch has no records.', 'Delete'))) return;
        await this.api.delete(`/branches/${b._id}`);
        await this.ui.toast('Branch deleted', 'success');
      } else return;
      this.load();
    } catch (e) {
      this.ui.error(e);
    }
  }
}
