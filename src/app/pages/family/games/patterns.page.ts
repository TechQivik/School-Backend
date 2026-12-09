import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { RewardsService } from '../../../core/ai.service';
import { GameBarComponent } from './game-bar.component';

interface Puzzle { seq: number[]; answer: number; options: number[]; rule: string; }
const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

/** Builds a number sequence puzzle; harder levels use more kinds of patterns. */
function makePuzzle(level: number): Puzzle {
  const kinds = level === 1 ? ['add', 'sub'] : level === 2 ? ['add', 'sub', 'mul', 'squares'] : ['add', 'mul', 'squares', 'grow', 'alt', 'fib'];
  const kind = kinds[rnd(0, kinds.length - 1)];
  let seq: number[] = [], rule = '';
  if (kind === 'add') { const s = rnd(1, 20), d = rnd(2, level === 1 ? 5 : 12); seq = [0, 1, 2, 3, 4].map((i) => s + i * d); rule = `Add ${d} each time`; }
  else if (kind === 'sub') { const d = rnd(2, 9), s = d * 5 + rnd(5, 40); seq = [0, 1, 2, 3, 4].map((i) => s - i * d); rule = `Take away ${d} each time`; }
  else if (kind === 'mul') { const s = rnd(1, 4), m = rnd(2, 3); seq = [0, 1, 2, 3, 4].map((i) => s * m ** i); rule = `Multiply by ${m} each time`; }
  else if (kind === 'squares') { const s = rnd(1, 6); seq = [0, 1, 2, 3, 4].map((i) => (s + i) ** 2); rule = 'Square numbers (n × n)'; }
  else if (kind === 'grow') { let v = rnd(1, 10); const s = rnd(1, 3); seq = [v]; for (let i = 1; i < 5; i++) { v += s + i - 1; seq.push(v); } rule = 'The gap grows by 1 each time'; }
  else if (kind === 'alt') { const s = rnd(5, 20), a = rnd(3, 8), b = rnd(1, 3); seq = [s]; for (let i = 1; i < 5; i++) seq.push(seq[i - 1] + (i % 2 ? a : -b)); rule = `Add ${a}, take away ${b}, again and again`; }
  else { const a = rnd(1, 3), b = rnd(2, 5); seq = [a, b]; for (let i = 2; i < 5; i++) seq.push(seq[i - 1] + seq[i - 2]); rule = 'Add the two numbers before'; }
  const answer = seq[4];
  const opts = new Set<number>([answer]);
  while (opts.size < 4) { const d = answer + rnd(-6, 6); if (d !== answer && d >= 0) opts.add(d); }
  return { seq: seq.slice(0, 4), answer, options: [...opts].sort(() => Math.random() - 0.5), rule };
}

/** Number Patterns: find the next number. Works offline. */
@Component({
  selector: 'app-patterns',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar title="Number Patterns" [sub]="stage() === 'play' ? 'Puzzle ' + (n() + 1) + ' of 8' : 'What comes next?'" grad="linear-gradient(135deg,#0d9488,#84cc16)"
        [score]="stage() === 'play' ? right() * 10 : null" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @switch (stage()) {
          @case ('setup') {
            <div class="intro fx-card fx-pop"><div class="emo">🔢</div><b>Spot the pattern</b><p>Look at the numbers, find the rule, and pick the number that comes next.</p></div>
            <div class="gm-h" style="margin-top: 18px">Level</div>
            <div class="lv">
              @for (l of levels; track l.n) { <button class="opt" [class.on]="level() === l.n" (click)="level.set(l.n)"><span>{{ l.e }}</span>{{ l.label }}</button> }
            </div>
            <button class="gm-cta green" (click)="start()"><ion-icon name="flash" /> Start</button>
          }
          @case ('play') {
            <div class="gm-progress"><span style="background:linear-gradient(90deg,#0d9488,#84cc16)" [style.width.%]="(n() / 8) * 100"></span></div>
            <div class="seq fx-card fx-pop">
              @for (x of p().seq; track $index) { <span class="num">{{ x }}</span><span class="sep">,</span> }
              <span class="num q">{{ picked() !== null ? p().answer : '?' }}</span>
            </div>
            <div class="opts">
              @for (o of p().options; track o) {
                <button class="o" [class.right]="picked() !== null && o === p().answer" [class.wrong]="picked() === o && o !== p().answer" [disabled]="picked() !== null" (click)="choose(o)">{{ o }}</button>
              }
            </div>
            @if (picked() !== null) {
              <div class="rule fx-pop" [class.good]="picked() === p().answer"><b>{{ picked() === p().answer ? 'Correct! 🎉' : 'Not quite 🤔' }}</b> {{ p().rule }}.</div>
              <button class="gm-cta green" (click)="next()">{{ n() + 1 < 8 ? 'Next puzzle' : 'See my score' }} <ion-icon name="arrow-forward-outline" /></button>
            }
          }
          @case ('done') {
            <div class="gm-result fx-card">
              <div class="medal">{{ right() === 8 ? '🏆' : right() >= 6 ? '🥇' : right() >= 3 ? '🥈' : '💪' }}</div>
              <h2>{{ right() }} / 8 solved</h2>
              <p>Pattern spotting makes maths easier!</p>
              <div class="pts"><ion-icon name="star" /> +{{ right() * 10 }} points</div>
            </div>
            <button class="gm-cta green" (click)="start()"><ion-icon name="refresh-outline" /> Play again</button>
            <button class="gm-cta alt" (click)="stage.set('setup')">Change level</button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .green { background: linear-gradient(135deg, #0d9488, #84cc16) !important; box-shadow: 0 12px 24px rgba(13, 148, 136, 0.28) !important; }
    .intro { padding: 20px; text-align: center; } .intro .emo { font-size: 46px; } .intro b { font-size: 19px; }
    .intro p { margin: 6px 0 0; color: var(--tq-muted); font-size: 14px; line-height: 1.45; }
    .lv { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .opt { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 14px 6px; border-radius: 16px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-weight: 750; color: var(--tq-text); }
    .opt span { font-size: 24px; } .opt.on { border-color: #0d9488; background: #f0fdfa; }
    .seq { display: flex; justify-content: center; align-items: baseline; flex-wrap: wrap; gap: 4px; padding: 26px 8px; }
    .num { font-size: 30px; font-weight: 850; color: #134e4a; }
    .num.q { min-width: 52px; text-align: center; padding: 0 8px; border-radius: 12px; background: #f0fdfa; color: #0d9488; }
    .sep { font-size: 26px; color: #94a3b8; margin-right: 6px; }
    .opts { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 16px; }
    .o { padding: 18px 0; border-radius: 18px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-size: 24px; font-weight: 800; color: #134e4a; }
    .o:disabled { opacity: 1; }
    .o.right { background: #ecfdf3; border-color: #22c55e; color: #15803d; }
    .o.wrong { background: #fff1f2; border-color: #f43f5e; color: #e11d48; animation: fxShake 0.35s; }
    .rule { margin-top: 14px; padding: 14px; border-radius: 16px; background: #fff7ed; color: #9a3412; font-size: 14.5px; line-height: 1.5; }
    .rule.good { background: #ecfdf3; color: #166534; }
  `,
})
export class PatternsPage {
  private rewards = inject(RewardsService);
  protected levels = [{ n: 1, label: 'Easy', e: '🐣' }, { n: 2, label: 'Medium', e: '🦊' }, { n: 3, label: 'Hard', e: '🦁' }];
  protected level = signal(1);
  protected stage = signal<'setup' | 'play' | 'done'>('setup');
  protected p = signal<Puzzle>(makePuzzle(1));
  protected n = signal(0);
  protected right = signal(0);
  protected picked = signal<number | null>(null);

  start() {
    this.n.set(0);
    this.right.set(0);
    this.picked.set(null);
    this.p.set(makePuzzle(this.level()));
    this.stage.set('play');
  }
  choose(o: number) {
    if (this.picked() !== null) return;
    this.picked.set(o);
    if (o === this.p().answer) this.right.update((r) => r + 1);
  }
  async next() {
    if (this.n() + 1 < 8) {
      this.n.update((v) => v + 1);
      this.picked.set(null);
      this.p.set(makePuzzle(this.level()));
      return;
    }
    this.stage.set('done');
    await this.rewards.award('patterns', this.right() * 10);
  }
}
