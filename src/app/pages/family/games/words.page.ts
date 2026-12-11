import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { AiService, PuzzleWord, RewardsService } from '../../../core/ai.service';
import { FamilyService } from '../../../core/family.service';
import { GameBarComponent } from './game-bar.component';

const TOPICS = ['Animals', 'Science', 'Space', 'Fruits & Food', 'Sports', 'Our Body', 'Countries', 'Computers'];

interface Tile { ch: string; used: boolean; }

function shuffle(word: string): string[] {
  const a = word.split('');
  for (let k = 0; k < 8; k++) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    if (a.join('') !== word) break;
  }
  return a;
}

/** Word Scramble: tap the letter tiles to spell the word that matches the clue. */
@Component({
  selector: 'app-words',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar title="Word Scramble" [sub]="stage() === 'play' ? 'Word ' + (i() + 1) + ' of ' + words().length : 'Unscramble the letters'"
        grad="linear-gradient(135deg,#ec4899,#f97316)" [score]="stage() === 'play' ? score() : null" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @switch (stage()) {
          @case ('setup') {
            <div class="gm-h">Pick a topic</div>
            <div class="topics">
              @for (t of topics; track t) {
                <button class="topic" [class.on]="topic() === t" (click)="topic.set(t)">{{ t }}</button>
              }
            </div>
            <button class="gm-cta warm" (click)="start()"><ion-icon name="extension-puzzle" /> Play</button>
            @if (err()) { <div class="gm-err">{{ err() }}</div> }
          }
          @case ('loading') {
            <div class="gm-loading"><div class="orb warm"><ion-icon name="extension-puzzle" /></div>Mixing up some {{ topic() }} words…</div>
          }
          @case ('play') {
            <div class="gm-progress"><span [style.width.%]="(i() / words().length) * 100"></span></div>
            <div class="clue fx-card fx-pop">
              <span class="cl">Clue</span>
              <div>{{ words()[i()].hint }}</div>
              <div class="len">{{ words()[i()].word.length }} letters</div>
            </div>
            <div class="slots" [class.fx-shake]="shake()" [class.win]="solved()">
              @for (s of slots(); track $index) {
                <button class="slot" [class.fill]="!!s" (click)="unpick($index)">{{ s?.ch || '' }}</button>
              }
            </div>
            <div class="tiles">
              @for (t of tiles(); track $index) {
                <button class="tile" [class.used]="t.used" [disabled]="t.used || solved()" (click)="pick($index)">{{ t.ch }}</button>
              }
            </div>
            @if (solved()) {
              <div class="won fx-pop">🎉 <b>{{ words()[i()].word }}</b> – brilliant!</div>
              <button class="gm-cta warm" (click)="next()">{{ i() + 1 < words().length ? 'Next word' : 'Finish' }} <ion-icon name="arrow-forward-outline" /></button>
            } @else {
              <div class="row">
                <button class="mini" (click)="clear()"><ion-icon name="backspace-outline" /> Clear</button>
                <button class="mini" (click)="reshuffle()"><ion-icon name="shuffle" /> Shuffle</button>
                <button class="mini" (click)="hint()" [disabled]="hinted()"><ion-icon name="bulb" /> Hint</button>
                <button class="mini" (click)="skip()">Skip</button>
              </div>
            }
          }
          @case ('done') {
            <div class="gm-result fx-card">
              <div class="medal">{{ solvedCount() === words().length ? '🏆' : solvedCount() >= 3 ? '🌟' : '💪' }}</div>
              <h2>{{ solvedCount() }} of {{ words().length }} words</h2>
              <p>{{ topic() }} · great brain workout!</p>
              <div class="pts"><ion-icon name="star" /> +{{ score() }} points</div>
            </div>
            <button class="gm-cta warm" (click)="start()"><ion-icon name="refresh-outline" /> Play again</button>
            <button class="gm-cta alt" (click)="stage.set('setup')">Change topic</button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .topics { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .topic { padding: 16px 12px; border-radius: 16px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-weight: 700; font-size: 14.5px; color: var(--tq-text); }
    .topic.on { border-color: #ec4899; background: #fff0f7; color: #be185d; }
    .warm { background: linear-gradient(135deg, #ec4899, #f97316) !important; box-shadow: 0 12px 24px rgba(236, 72, 153, 0.28) !important; }
    .orb.warm { background: linear-gradient(135deg, #ec4899, #f97316); }
    .gm-progress span { background: linear-gradient(90deg, #ec4899, #f97316); }
    .clue { padding: 16px; font-size: 16px; font-weight: 650; line-height: 1.45; text-align: center; }
    .cl { display: inline-block; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #be185d; background: #fff0f7; padding: 4px 9px; border-radius: 8px; margin-bottom: 8px; }
    .len { margin-top: 6px; font-size: 12px; color: var(--tq-muted); font-weight: 500; }
    .slots { display: flex; justify-content: center; flex-wrap: wrap; gap: 6px; margin: 22px 0 18px; }
    .slot { width: 38px; height: 46px; border-radius: 12px; border: 2px dashed #f9a8d4; background: #fff; font: inherit; font-size: 21px; font-weight: 800; color: #9d174d; }
    .slot.fill { border-style: solid; border-color: #ec4899; background: #fff0f7; }
    .win .slot { border-color: #22c55e; background: #ecfdf3; color: #15803d; animation: fxPop 0.4s both; }
    .tiles { display: flex; justify-content: center; flex-wrap: wrap; gap: 8px; }
    .tile { width: 46px; height: 50px; border-radius: 14px; border: 0; font: inherit; font-size: 22px; font-weight: 800; color: #fff;
      background: linear-gradient(160deg, #f472b6, #f97316); box-shadow: 0 5px 0 #c2410c, 0 10px 16px rgba(249, 115, 22, 0.25); transition: transform 0.1s; }
    .tile:active { transform: translateY(3px); box-shadow: 0 2px 0 #c2410c; }
    .tile.used { opacity: 0.18; box-shadow: none; }
    .row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 24px; }
    .mini { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 10px 4px; border-radius: 14px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit;
      font-size: 12px; font-weight: 700; color: #475569; }
    .mini ion-icon { font-size: 19px; }
    .mini:disabled { opacity: 0.4; }
    .won { margin-top: 20px; text-align: center; font-size: 17px; color: #15803d; }
  `,
})
export class WordsPage {
  private ai = inject(AiService);
  private rewards = inject(RewardsService);
  private family = inject(FamilyService);
  protected topics = TOPICS;
  protected topic = signal('Animals');
  protected stage = signal<'setup' | 'loading' | 'play' | 'done'>('setup');
  protected words = signal<PuzzleWord[]>([]);
  protected i = signal(0);
  protected tiles = signal<Tile[]>([]);
  protected order = signal<number[]>([]); // tile indexes placed into the slots, in order
  protected shake = signal(false);
  protected hinted = signal(false);
  protected score = signal(0);
  protected solvedCount = signal(0);
  protected err = signal('');

  protected slots = computed(() => {
    const w = this.words()[this.i()]?.word || '';
    const t = this.tiles();
    return Array.from({ length: w.length }, (_, k) => (this.order()[k] !== undefined ? t[this.order()[k]] : null));
  });
  protected solved = computed(() => {
    const w = this.words()[this.i()]?.word;
    return !!w && this.order().length === w.length && this.order().map((k) => this.tiles()[k].ch).join('') === w;
  });

  ionViewWillEnter() {
    this.family.load();
  }

  async start() {
    this.err.set('');
    this.stage.set('loading');
    try {
      const r = await this.ai.wordPuzzle(this.topic(), this.family.selected()?._id);
      this.words.set(r.words.map((w) => ({ ...w, word: w.word.toUpperCase() })));
      this.i.set(0);
      this.score.set(0);
      this.solvedCount.set(0);
      this.setup();
      this.stage.set('play');
    } catch (e: any) {
      this.err.set(e?.message || 'Could not make the puzzle. Please try again.');
      this.stage.set('setup');
    }
  }

  private setup() {
    this.tiles.set(shuffle(this.words()[this.i()].word).map((ch) => ({ ch, used: false })));
    this.order.set([]);
    this.hinted.set(false);
  }

  pick(k: number) {
    const w = this.words()[this.i()].word;
    if (this.order().length >= w.length) return;
    this.tiles.update((t) => t.map((x, j) => (j === k ? { ...x, used: true } : x)));
    this.order.update((o) => [...o, k]);
    if (this.order().length === w.length) {
      if (this.solved()) {
        this.solvedCount.update((c) => c + 1);
        this.score.update((s) => s + (this.hinted() ? 8 : 15));
      } else {
        this.shake.set(true);
        setTimeout(() => { this.shake.set(false); this.clear(); }, 450);
      }
    }
  }

  unpick(slot: number) {
    if (this.solved()) return;
    const removed = this.order().slice(slot);
    this.order.update((o) => o.slice(0, slot));
    this.tiles.update((t) => t.map((x, j) => (removed.includes(j) ? { ...x, used: false } : x)));
  }

  clear() {
    this.unpick(0);
  }

  reshuffle() {
    this.clear();
    this.setup();
  }

  hint() {
    // place the first letter correctly
    this.clear();
    const first = this.words()[this.i()].word[0];
    const k = this.tiles().findIndex((t) => t.ch === first);
    this.hinted.set(true);
    if (k >= 0) this.pick(k);
  }

  skip() {
    this.next();
  }

  async next() {
    if (this.i() + 1 < this.words().length) {
      this.i.update((v) => v + 1);
      this.setup();
      return;
    }
    this.stage.set('done');
    await this.rewards.award('words', this.score());
  }
}
