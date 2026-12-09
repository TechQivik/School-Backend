import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { RewardsService } from '../../../core/ai.service';
import { GameBarComponent } from './game-bar.component';

const THEMES: Record<string, string[]> = {
  Animals: ['🐘', '🦁', '🐯', '🐒', '🦒', '🐼', '🐢', '🦜', '🐬', '🐫'],
  Fruits: ['🍎', '🍌', '🍇', '🥭', '🍍', '🍉', '🍓', '🥥', '🍊', '🍒'],
  Space: ['🌍', '🌙', '⭐', '☀️', '🪐', '🚀', '🛰️', '☄️', '👩‍🚀', '🔭'],
  Sports: ['🏏', '⚽', '🏀', '🏸', '🎾', '🏑', '🏐', '🥊', '🏊', '🚴'],
};
interface Card { e: string; open: boolean; done: boolean; }

/** Memory Match: flip two cards at a time and find all the pairs. Works offline. */
@Component({
  selector: 'app-memory',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar title="Memory Match" [sub]="stage() === 'play' ? moves() + ' moves · ' + secs() + 's' : 'Find all the pairs'" grad="linear-gradient(135deg,#f97316,#facc15)"
        [score]="stage() === 'play' ? pairs() : null" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @switch (stage()) {
          @case ('setup') {
            <div class="gm-h">Theme</div>
            <div class="row">
              @for (t of themes; track t) { <button class="opt" [class.on]="theme() === t" (click)="theme.set(t)"><span>{{ themeIcon(t) }}</span>{{ t }}</button> }
            </div>
            <div class="gm-h" style="margin-top: 18px">Size</div>
            <div class="row three">
              @for (s of sizes; track s.n) { <button class="opt" [class.on]="size() === s.n" (click)="size.set(s.n)"><b>{{ s.label }}</b><small>{{ s.n }} pairs</small></button> }
            </div>
            <button class="gm-cta warm" (click)="start()"><ion-icon name="flash" /> Start</button>
          }
          @case ('play') {
            <div class="grid" [class.g4]="cards().length <= 12" [class.g5]="cards().length > 12">
              @for (c of cards(); track $index) {
                <button class="card" [class.open]="c.open || c.done" [class.done]="c.done" (click)="flip($index)" [attr.aria-label]="c.open || c.done ? c.e : 'Hidden card'">
                  <span class="face">{{ c.open || c.done ? c.e : '?' }}</span>
                </button>
              }
            </div>
          }
          @case ('done') {
            <div class="gm-result fx-card">
              <div class="medal">{{ moves() <= size() + 3 ? '🏆' : moves() <= size() * 2 ? '🥇' : '🥈' }}</div>
              <h2>All {{ size() }} pairs found!</h2>
              <p>{{ moves() }} moves · {{ secs() }} seconds</p>
              <div class="pts"><ion-icon name="star" /> +{{ points() }} points</div>
            </div>
            <button class="gm-cta warm" (click)="start()"><ion-icon name="refresh-outline" /> Play again</button>
            <button class="gm-cta alt" (click)="stage.set('setup')">Change theme</button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .warm { background: linear-gradient(135deg, #f97316, #facc15) !important; box-shadow: 0 12px 24px rgba(249, 115, 22, 0.28) !important; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .row.three { grid-template-columns: repeat(3, 1fr); }
    .opt { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 14px 8px; border-radius: 16px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-weight: 700; font-size: 14px; color: var(--tq-text); }
    .opt span { font-size: 26px; } .opt small { font-size: 11.5px; color: var(--tq-muted); font-weight: 500; }
    .opt.on { border-color: #f97316; background: #fff7ed; }
    .grid { display: grid; gap: 8px; }
    .g4 { grid-template-columns: repeat(4, 1fr); } .g5 { grid-template-columns: repeat(5, 1fr); }
    .card { aspect-ratio: 3 / 4; border: 0; border-radius: 14px; font: inherit; display: grid; place-items: center; cursor: pointer;
      background: linear-gradient(150deg, #fb923c, #f59e0b); box-shadow: 0 4px 0 #c2410c; color: #fff; transition: transform 0.25s, background 0.25s; }
    .card .face { font-size: 28px; font-weight: 900; }
    .card.open { background: #fff; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.1); transform: rotateY(180deg); }
    .card.open .face { transform: rotateY(180deg); }
    .card.done { background: #ecfdf3; box-shadow: none; opacity: 0.75; }
  `,
})
export class MemoryPage implements OnDestroy {
  private rewards = inject(RewardsService);
  protected themes = Object.keys(THEMES);
  protected themeIcon = (t: string) => THEMES[t][0];
  protected sizes = [{ n: 6, label: 'Easy' }, { n: 8, label: 'Medium' }, { n: 10, label: 'Hard' }];
  protected theme = signal('Animals');
  protected size = signal(6);
  protected stage = signal<'setup' | 'play' | 'done'>('setup');
  protected cards = signal<Card[]>([]);
  protected moves = signal(0);
  protected secs = signal(0);
  protected pairs = computed(() => this.cards().filter((c) => c.done).length / 2);
  protected points = computed(() => Math.max(10, this.size() * 10 - Math.max(0, this.moves() - this.size()) * 2));
  private first: number | null = null;
  private busy = false;
  private timer?: ReturnType<typeof setInterval>;

  start() {
    const pick = [...THEMES[this.theme()]].sort(() => Math.random() - 0.5).slice(0, this.size());
    this.cards.set([...pick, ...pick].sort(() => Math.random() - 0.5).map((e) => ({ e, open: false, done: false })));
    this.moves.set(0);
    this.secs.set(0);
    this.first = null;
    this.busy = false;
    this.stage.set('play');
    clearInterval(this.timer);
    this.timer = setInterval(() => this.secs.update((s) => s + 1), 1000);
  }

  flip(k: number) {
    const c = this.cards()[k];
    if (this.busy || c.open || c.done) return;
    this.set(k, { open: true });
    if (this.first === null) { this.first = k; return; }
    const a = this.first;
    this.first = null;
    this.moves.update((m) => m + 1);
    if (this.cards()[a].e === c.e) {
      this.set(a, { done: true }); this.set(k, { done: true });
      if (this.cards().every((x) => x.done)) this.finish();
    } else {
      this.busy = true;
      setTimeout(() => { this.set(a, { open: false }); this.set(k, { open: false }); this.busy = false; }, 750);
    }
  }

  private set(k: number, p: Partial<Card>) {
    this.cards.update((l) => l.map((x, j) => (j === k ? { ...x, ...p } : x)));
  }

  private async finish() {
    clearInterval(this.timer);
    setTimeout(() => this.stage.set('done'), 500);
    await this.rewards.award('memory', this.points());
  }

  ionViewWillLeave() {
    clearInterval(this.timer);
    if (this.stage() === 'play') this.stage.set('setup');
  }
  ngOnDestroy() {
    clearInterval(this.timer);
  }
}
