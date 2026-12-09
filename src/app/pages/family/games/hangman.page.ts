import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { AiService, PuzzleWord, RewardsService } from '../../../core/ai.service';
import { FamilyService } from '../../../core/family.service';
import { GameBarComponent } from './game-bar.component';

const TOPICS = ['Animals', 'Birds', 'Fruits & Vegetables', 'Space', 'Our Body', 'Sports', 'Jobs', 'Weather'];
const LIVES = 6;
const KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Guess the Word: AI picks words for the child's class, the child guesses letters before the balloons pop. */
@Component({
  selector: 'app-hangman',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar title="Guess the Word" [sub]="stage() === 'play' ? 'Word ' + (i() + 1) + ' of ' + words().length : 'Save the balloons!'"
        grad="linear-gradient(135deg,#8b5cf6,#ec4899)" [score]="stage() === 'play' ? score() : null" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @switch (stage()) {
          @case ('setup') {
            <div class="gm-h">Pick a topic</div>
            <div class="topics">
              @for (t of topics; track t) { <button class="topic" [class.on]="topic() === t" (click)="topic.set(t)">{{ t }}</button> }
            </div>
            <button class="gm-cta" style="background:linear-gradient(135deg,#8b5cf6,#ec4899)" (click)="start()"><ion-icon name="rocket" /> Play</button>
            @if (err()) { <div class="gm-err">{{ err() }}</div> }
          }
          @case ('loading') { <div class="gm-loading"><div class="orb" style="background:linear-gradient(135deg,#8b5cf6,#ec4899)"><ion-icon name="sparkles" /></div>Choosing {{ topic() }} words…</div> }
          @case ('play') {
            <div class="balloons" aria-label="Lives left">
              @for (b of lifeList(); track $index) { <span [class.pop]="$index >= lives()">🎈</span> }
            </div>
            <div class="clue fx-card"><span class="cl">Clue</span><div>{{ words()[i()].hint }}</div></div>
            <div class="word" [class.win]="won()" [class.lost]="lost()">
              @for (c of letters(); track $index) { <span class="ch">{{ shown().has(c) || lost() ? c : '' }}</span> }
            </div>
            @if (won() || lost()) {
              <div class="res fx-pop" [class.bad]="lost()">{{ won() ? '🎉 Well done!' : '💥 The word was ' + words()[i()].word }}</div>
              <button class="gm-cta" style="background:linear-gradient(135deg,#8b5cf6,#ec4899)" (click)="next()">{{ i() + 1 < words().length ? 'Next word' : 'Finish' }} <ion-icon name="arrow-forward-outline" /></button>
            } @else {
              <div class="keys">
                @for (k of keys; track k) {
                  <button class="key" [class.ok]="guessed().has(k) && letters().includes(k)" [class.no]="guessed().has(k) && !letters().includes(k)"
                    [disabled]="guessed().has(k)" (click)="guess(k)">{{ k }}</button>
                }
              </div>
            }
          }
          @case ('done') {
            <div class="gm-result fx-card">
              <div class="medal">{{ solved() === words().length ? '🏆' : solved() >= 2 ? '🌟' : '💪' }}</div>
              <h2>{{ solved() }} of {{ words().length }} words</h2>
              <p>{{ topic() }} · great spelling!</p>
              <div class="pts"><ion-icon name="star" /> +{{ score() }} points</div>
            </div>
            <button class="gm-cta" style="background:linear-gradient(135deg,#8b5cf6,#ec4899)" (click)="start()"><ion-icon name="refresh-outline" /> Play again</button>
            <button class="gm-cta alt" (click)="stage.set('setup')">Change topic</button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .topics { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .topic { padding: 15px 10px; border-radius: 16px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-weight: 700; font-size: 14.5px; color: var(--tq-text); }
    .topic.on { border-color: #8b5cf6; background: #f5f0ff; color: #6d28d9; }
    .balloons { display: flex; justify-content: center; gap: 6px; font-size: 28px; margin-bottom: 12px; }
    .balloons span { transition: transform 0.3s, opacity 0.3s; }
    .balloons .pop { opacity: 0.15; transform: scale(0.6); filter: grayscale(1); }
    .clue { padding: 14px; text-align: center; font-size: 15.5px; font-weight: 650; line-height: 1.45; }
    .cl { display: inline-block; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #6d28d9; background: #f5f0ff; padding: 4px 9px; border-radius: 8px; margin-bottom: 6px; }
    .word { display: flex; justify-content: center; flex-wrap: wrap; gap: 6px; margin: 22px 0; }
    .ch { width: 34px; height: 44px; border-bottom: 3px solid #8b5cf6; display: grid; place-items: center; font-size: 24px; font-weight: 850; color: #4c1d95; }
    .win .ch { color: #15803d; border-color: #22c55e; animation: fxPop 0.4s both; }
    .lost .ch { color: #dc2626; border-color: #f43f5e; }
    .keys { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
    .key { height: 44px; border-radius: 11px; border: 0; font: inherit; font-size: 17px; font-weight: 800; color: #4c1d95; background: #fff; box-shadow: 0 3px 0 #ddd6fe, 0 6px 12px rgba(139, 92, 246, 0.1); }
    .key:active { transform: translateY(2px); }
    .key.ok { background: #dcfce7; color: #15803d; box-shadow: none; }
    .key.no { background: #f1f5f9; color: #cbd5e1; box-shadow: none; }
    .res { text-align: center; font-size: 17px; font-weight: 750; color: #15803d; margin-bottom: 4px; }
    .res.bad { color: #dc2626; }
  `,
})
export class HangmanPage {
  private ai = inject(AiService);
  private rewards = inject(RewardsService);
  private family = inject(FamilyService);
  protected topics = TOPICS;
  protected keys = KEYS;
  protected topic = signal('Animals');
  protected stage = signal<'setup' | 'loading' | 'play' | 'done'>('setup');
  protected words = signal<PuzzleWord[]>([]);
  protected i = signal(0);
  protected guessed = signal<Set<string>>(new Set());
  protected score = signal(0);
  protected solved = signal(0);
  protected err = signal('');
  protected lifeList = computed(() => Array.from({ length: LIVES }));
  protected letters = computed(() => (this.words()[this.i()]?.word || '').split(''));
  protected shown = computed(() => new Set([...this.guessed()].filter((k) => this.letters().includes(k))));
  protected lives = computed(() => LIVES - [...this.guessed()].filter((k) => !this.letters().includes(k)).length);
  protected won = computed(() => this.letters().length > 0 && this.letters().every((c) => this.guessed().has(c)));
  protected lost = computed(() => this.lives() <= 0 && !this.won());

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
      this.solved.set(0);
      this.guessed.set(new Set());
      this.stage.set('play');
    } catch (e: any) {
      this.err.set(e?.message || 'Could not get words. Please try again.');
      this.stage.set('setup');
    }
  }

  guess(k: string) {
    if (this.won() || this.lost()) return;
    this.guessed.update((g) => new Set(g).add(k));
    if (this.won()) {
      this.solved.update((v) => v + 1);
      this.score.update((v) => v + 10 + this.lives() * 2); // fewer mistakes = more points
    }
  }

  async next() {
    if (this.i() + 1 < this.words().length) {
      this.i.update((v) => v + 1);
      this.guessed.set(new Set());
      return;
    }
    this.stage.set('done');
    await this.rewards.award('hangman', this.score());
  }
}
