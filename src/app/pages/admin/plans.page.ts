import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButtons, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonMenuButton, IonRefresher, IonRefresherContent, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';

@Component({
  selector: 'app-plans',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonFab, IonFabButton, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonIcon, IonRefresher, IonRefresherContent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>Subscription plans</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        @for (p of items(); track p._id; let i = $index) {
          <a class="plan tq-card" [routerLink]="['/admin/plans', p._id]" [class.featured]="i === items().length - 1 && items().length > 1">
            <div class="top">
              <div>
                <div class="name">{{ p.name }}</div>
                <div class="code">{{ p.code }}</div>
              </div>
              @if (p.isActive === false) { <span class="tq-chip danger">Inactive</span> } @else { <span class="tq-chip success">Active</span> }
            </div>
            <div class="price">₹{{ (p.price || 0).toLocaleString('en-IN') }}<small> / {{ (p.billingCycle || 'YEARLY').toLowerCase() === 'monthly' ? 'month' : 'year' }}</small></div>
            @if (p.description) { <p class="desc">{{ p.description }}</p> }
            <div class="limits">
              <span><ion-icon name="people-outline" /> {{ p.maxStudents }} students</span>
              <span><ion-icon name="business-outline" /> {{ p.maxBranches || 1 }} branch{{ (p.maxBranches || 1) > 1 ? 'es' : '' }}</span>
              <span><ion-icon name="grid-outline" /> {{ (p.modules || []).length }} modules</span>
            </div>
            <div class="mods">
              @for (m of (p.modules || []).slice(0, 10); track m) { <span class="mod"><ion-icon name="checkmark-circle" />{{ pretty(m) }}</span> }
              @if ((p.modules || []).length > 10) { <span class="more">+{{ p.modules.length - 10 }} more</span> }
            </div>
            <div class="edit"><ion-icon name="create-outline" /> Tap to edit</div>
          </a>
        } @empty {
          <div class="tq-card tq-empty"><div class="ico"><ion-icon name="pricetags-outline" /></div><h3>No plans yet</h3><p>Tap + to create your first plan.</p></div>
        }
      </div>
      <ion-fab slot="fixed" vertical="bottom" horizontal="end">
        <ion-fab-button routerLink="/admin/plans/new" aria-label="Create plan"><ion-icon name="add-outline" /></ion-fab-button>
      </ion-fab>
    </ion-content>
  `,
  styles: `
    .plan { display: block; padding: 18px; margin-bottom: 14px; text-decoration: none; color: var(--tq-text); }
    .edit { display: flex; align-items: center; gap: 6px; margin-top: 14px; font-size: 13px; font-weight: 600; color: var(--tq-blue); }
    .tq-page { padding-bottom: 96px; }
    .plan.featured { border: 2px solid var(--tq-blue); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; }
    .name { font-weight: 750; font-size: 18px; letter-spacing: -0.3px; }
    .code { font-size: 12px; color: var(--tq-muted); font-weight: 600; margin-top: 2px; }
    .price { font-size: 30px; font-weight: 800; letter-spacing: -1px; margin: 12px 0 4px; background: var(--tq-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .price small { font-size: 14px; font-weight: 500; color: var(--tq-muted); -webkit-text-fill-color: var(--tq-muted); letter-spacing: 0; }
    .desc { margin: 4px 0 0; font-size: 14px; color: #475569; }
    .limits { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0; }
    .limits span { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 10px; background: var(--tq-bg); font-size: 12.5px; font-weight: 600; color: #334155; }
    .limits ion-icon { color: var(--tq-blue); }
    .mods { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; padding-top: 14px; border-top: 1px solid var(--tq-border); }
    .mod { display: flex; align-items: center; gap: 6px; font-size: 13px; color: #334155; text-transform: capitalize; }
    .mod ion-icon { color: var(--tq-green); flex: 0 0 auto; }
    .more { font-size: 13px; color: var(--tq-blue); font-weight: 600; }
  `,
})
export class PlansPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  protected items = signal<any[]>([]);
  protected pretty = (m: string) => m.replaceAll('_', ' ').toLowerCase();

  ionViewWillEnter() {
    this.load();
  }

  async load() {
    const cached = this.api.peek('/plans');
    if (cached) this.items.set(cached.data.items);
    try {
      this.items.set((await this.api.get('/plans')).data.items);
    } catch (e) {
      this.ui.error(e);
    }
  }

  async refresh(ev: CustomEvent) {
    await this.load();
    (ev.target as HTMLIonRefresherElement).complete();
  }
}
