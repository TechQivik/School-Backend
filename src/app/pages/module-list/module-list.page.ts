import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  IonMenuButton, IonButtons, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonInfiniteScroll, IonInfiniteScrollContent,
  IonRefresher, IonRefresherContent, IonSearchbar, IonSkeletonText, IonTitle, IonToolbar,
} from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { NamesService } from '../../core/names.service';
import { UiService } from '../../core/ui.service';
import { AuthService } from '../../core/auth.service';
import { can, findModule, recordTitle, refSourcesOf, formatValue, subtitle } from '../../core/modules';
import { chipClass, initials, tint } from '../../core/format';

@Component({
  selector: 'app-module-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonSearchbar, IonFab, IonFabButton, IonIcon,
    IonRefresher, IonRefresherContent, IonInfiniteScroll, IonInfiniteScrollContent, IonSkeletonText],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>{{ mod?.title }}</ion-title>
      </ion-toolbar>
      <ion-toolbar class="tq-sub">
        <ion-searchbar class="tq-search" [placeholder]="'Search ' + (mod?.title || '').toLowerCase()" [debounce]="400" (ionInput)="search($any($event.target).value)" />
      </ion-toolbar>
    </ion-header>

    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="reload($event)"><ion-refresher-content /></ion-refresher>
      <div class="tq-page">
        @if (loading() && !items().length) {
          @for (i of [1, 2, 3, 4, 5]; track i) {
            <div class="row tq-card"><ion-skeleton-text animated class="sk-av" /><div class="grow"><ion-skeleton-text animated style="width: 60%" /><ion-skeleton-text animated style="width: 40%" /></div></div>
          }
        } @else if (error()) {
          <div class="tq-card tq-empty">
            <div class="ico err"><ion-icon name="alert-circle-outline" /></div>
            <h3>Couldn’t load {{ mod?.title?.toLowerCase() }}</h3>
            <p>{{ error() }}</p>
          </div>
        } @else if (!items().length) {
          <div class="tq-card tq-empty">
            <div class="ico"><ion-icon [name]="mod?.icon || 'document-text-outline'" /></div>
            <h3>{{ q ? 'No results' : 'Nothing here yet' }}</h3>
            <p>{{ q ? 'Try a different search.' : canAdd() || canRun() ? 'Tap + to add the first one.' : 'New items will appear here.' }}</p>
          </div>
        } @else {
          <div class="count">{{ total() }} {{ total() === 1 ? 'record' : 'records' }}</div>
          @for (it of items(); track it._id) {
            <a class="row tq-card" [routerLink]="['/m', mod!.key, it._id]">
              <div class="tq-avatar" [style.background]="tintOf(it).bg" [style.color]="tintOf(it).fg">{{ ini(it) }}</div>
              <div class="grow">
                <div class="title">{{ title(it) }}</div>
                @if (sub(it)) { <div class="subt">{{ sub(it) }}</div> }
              </div>
              @if (mod!.badgeField && it[mod!.badgeField] !== undefined) {
                <span class="tq-chip" [class]="'tq-chip ' + chip(it[mod!.badgeField])">{{ fmt(it[mod!.badgeField]) }}</span>
              } @else {
                <ion-icon name="chevron-forward-outline" class="chev" />
              }
            </a>
          }
          <ion-infinite-scroll [disabled]="!hasMore()" (ionInfinite)="more($event)"><ion-infinite-scroll-content /></ion-infinite-scroll>
        }
      </div>

      @if (canRun()) {
        <ion-fab slot="fixed" vertical="bottom" horizontal="end">
          <ion-fab-button (click)="run()" [attr.aria-label]="mod!.runAction!.label"><ion-icon name="play-outline" /></ion-fab-button>
        </ion-fab>
      } @else if (canAdd()) {
        <ion-fab slot="fixed" vertical="bottom" horizontal="end">
          <ion-fab-button [routerLink]="['/m', mod!.key, 'new']" aria-label="Add"><ion-icon name="add-outline" /></ion-fab-button>
        </ion-fab>
      }
    </ion-content>
  `,
  styles: `
    .count { font-size: 13px; color: var(--tq-muted); font-weight: 600; margin: 2px 4px 10px; }
    .row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; margin-bottom: 10px; text-decoration: none; color: var(--tq-text); }
    .row:active { background: #f8fafc; }
    .grow { flex: 1; min-width: 0; }
    .title { font-weight: 650; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .subt { font-size: 13px; color: var(--tq-muted); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .chev { color: #cbd5e1; font-size: 18px; }
    .sk-av { width: 42px; height: 42px; border-radius: 12px; margin: 0; }
    .ico.err { background: #fdecec; color: #dc2626; }
  `,
})
export class ModuleListPage {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ui = inject(UiService);
  protected mod = findModule(inject(ActivatedRoute).snapshot.paramMap.get('key'));
  protected namesSvc = inject(NamesService);
  /** Record title with names instead of ids (class, subject …). */
  protected title(it: any) {
    return this.mod ? recordTitle(this.mod, it, this.namesSvc.names()) : '';
  }
  /** Parents / students see the bottom tab bar on the Notices tab. */
  protected familyTabs = computed(() => this.mod?.key === 'notifications' && ['PARENT', 'STUDENT'].includes(this.auth.user()?.role || ''));

  protected items = signal<any[]>([]);
  protected loading = signal(false);
  protected error = signal('');
  protected total = signal(0);
  private page = 1;
  private pages = 1;
  protected q = '';

  protected hasMore = computed(() => this.items().length < this.total());
  /** + button: allowed by the role settings, and the module has an add form. */
  protected canAdd = computed(() => !!this.mod && !this.mod.noCreate && !!this.mod.fields.length && can(this.auth.user()?.role, this.auth.permissions(), this.mod, 'create'));
  /** Server actions like "Run payroll" are School Admin only. */
  protected canRun = computed(() => !!this.mod?.runAction && this.auth.user()?.role === 'SCHOOL_ADMIN');
  protected fmt = formatValue;
  protected chip = chipClass;

  ionViewWillEnter() {
    if (this.mod) {
      this.namesSvc.refresh(); // names may have changed since last visit
      this.namesSvc.ensure(refSourcesOf(this.mod));
    }
    this.load(true);
  }

  protected sub(it: any) {
    return this.mod ? subtitle(this.mod, it, this.namesSvc.names()) : '';
  }
  protected ini(it: any) {
    return initials(this.title(it));
  }
  protected tintOf(it: any) {
    return tint(this.title(it));
  }

  async load(reset: boolean) {
    if (!this.mod) return this.error.set('Unknown module.');
    if (reset) this.page = 1;
    const query = { page: this.page, limit: 20, q: this.q };
    // Show the last loaded list straight away, then refresh it quietly.
    const cached = reset ? this.api.peek(`/school/${this.mod.path}`, query) : undefined;
    if (cached) {
      this.items.set(cached.data.items);
      this.total.set(cached.data.pagination.total);
      this.pages = cached.data.pagination.pages;
    }
    this.loading.set(!cached);
    this.error.set('');
    try {
      const r = await this.api.get(`/school/${this.mod.path}`, query);
      const { items, pagination } = r.data;
      this.items.set(reset ? items : [...this.items(), ...items]);
      this.total.set(pagination.total);
      this.pages = pagination.pages;
    } catch (e: any) {
      this.error.set(e.message);
      if (reset) this.items.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  /** Server action behind the + button (e.g. run payroll for a month). */
  async run() {
    const a = this.mod?.runAction;
    if (!a) return;
    const v = await this.ui.prompt(a.prompt, a.placeholder, a.hint);
    if (!v) return;
    if (a.pattern && !a.pattern.test(v)) return this.ui.toast(`Please enter ${a.placeholder}`, 'danger');
    try {
      const r = await this.api.post(`/school/${a.path}`, { [a.bodyKey]: v });
      await this.ui.toast(r.message || 'Done', 'success');
      this.load(true);
    } catch (e) {
      this.ui.error(e);
    }
  }

  search(v: string) {
    this.q = v || '';
    this.load(true);
  }

  async reload(ev: CustomEvent) {
    await this.load(true);
    (ev.target as HTMLIonRefresherElement).complete();
  }

  async more(ev: CustomEvent) {
    if (this.page < this.pages) {
      this.page++;
      await this.load(false);
    }
    (ev.target as HTMLIonInfiniteScrollElement).complete();
  }
}
