import { ChangeDetectionStrategy, Component, OnDestroy, inject, signal } from '@angular/core';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { RewardsService } from '../../../core/ai.service';
import { GameBarComponent } from './game-bar.component';

type Level = 'easy' | 'medium' | 'hard';
interface Sum { text: string; answer: number; options: number[]; }

const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

function makeSum(level: Level): Sum {
  const ops = level === 'easy' ? ['+', '-'] : level === 'medium' ? ['+', '-', '×'] : ['+', '-', '×', '÷'];
  const op = ops[rnd(0, ops.length - 1)];
  const max = level === 'easy' ? 20 : level === 'medium' ? 60 : 120;
  let a = rnd(1, max), b = rnd(1, max), answer: number;
  if (op === '+') answer = a + b;
  else if (op === '-') { if (b > a) [a, b] = [b, a]; answer = a - b; }
  else if (op === '×') { a = rnd(2, level === 'medium' ? 10 : 15); b = rnd(2, 12); answer = a * b; }
  else { b = rnd(2, 12); answer = rnd(2, 12); a = b * answer; }
  const opts = new Set<number>([answer]);
  while (opts.size < 4) {
    const d = answer + rnd(-10, 10);
    if (d >= 0 && d !== answer) opts.add(d);
  }
  return { text: `${a} ${op} ${b}`, answer, options: [...opts].sort(() => Math.random() - 0.5) };
}

/** Maths Sprint: answer as many sums as possible in 60 seconds. Works offline – no AI needed. */
@Component({
  selector: 'app-math',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar title="Maths Sprint" [sub]="stage() === 'play' ? left() + 's left' : 'Beat the clock!'" grad="linear-gradient(135deg,#14b8a6,#0ea5e9)"
        [score]="stage() === 'play' ? right() : null" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @switch (stage()) {
          @case ('setup') {
            <div class="intro fx-card fx-pop">
              <div class="big">⏱️</div>
              <b>60 seconds</b>
              <p>Tap the right answer as fast as you can. Every correct answer is +5 points.</p>
            </div>
            <div class="gm-h" style="margin-top: 20px">Difficulty</div>
            <div class="lv">
              @for (l of levels; track l.key) {
                <button class="lvb" [class.on]="level() === l.key" (click)="level.set(l.key)"><span>{{ l.emoji }}</span>{{ l.label }}<small>{{ l.hint }}</small></button>
              }
            </div>
            @if (rewards.best()['math']) { <div class="best"><ion-icon name="trophy" /> Your best: {{ rewards.best()['math'] }} points</div> }
            <button class="gm-cta cool" (click)="start()"><ion-icon name="flash" /> Go!</button>
          }
          @case ('play') {
            <div class="timer"><span [style.width.%]="(left() / 60) * 100" [class.low]="left() <= 10"></span></div>
            <div class="sum fx-card" [class.fx-shake]="flash() === 'bad'" [class.ok]="flash() === 'good'">
              {{ sum().text }} = ?
            </div>
            <div class="ans">
              @for (o of sum().options; track $index) {
                <button class="an" (click)="answer(o)">{{ o }}</button>
              }
            </div>
            <div class="tally"><span class="g">✔ {{ right() }}</span><span class="b">✘ {{ wrong() }}</span><span>🔥 {{ combo() }}</span></div>
          }
          @case ('done') {
            <div class="gm-result fx-card">
              <div class="medal">{{ right() >= 25 ? '🏆' : right() >= 15 ? '🥇' : right() >= 8 ? '🥈' : '💪' }}</div>
              <h2>{{ right() }} correct!</h2>
              <p>{{ wrong() }} wrong · best combo {{ bestCombo() }}</p>
              <div class="pts"><ion-icon name="star" /> +{{ right() * 5 }} points</div>
            </div>
            <button class="gm-cta cool" (click)="start()"><ion-icon name="refresh-outline" /> Play again</button>
            <button class="gm-cta alt" (click)="stage.set('setup')">Change difficulty</button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .cool { background: linear-gradient(135deg, #14b8a6, #0ea5e9) !important; box-shadow: 0 12px 24px rgba(14, 165, 233, 0.28) !important; }
    .intro { padding: 22px; text-align: center; }
    .intro .big { font-size: 46px; }
    .intro b { font-size: 20px; }
    .intro p { margin: 6px 0 0; color: var(--tq-muted); font-size: 14px; line-height: 1.45; }
    .lv { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .lvb { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 14px 6px; border-radius: 16px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-weight: 750; font-size: 14px; color: var(--tq-text); }
    .lvb span { font-size: 24px; }
    .lvb small { font-size: 11px; color: var(--tq-muted); font-weight: 500; }
    .lvb.on { border-color: #0ea5e9; background: #ecfeff; }
    .best { margin-top: 14px; display: flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 700; color: #b45309; }
    .timer { height: 10px; border-radius: 99px; background: #e0f2fe; overflow: hidden; }
    .timer span { display: block; height: 100%; background: linear-gradient(90deg, #14b8a6, #0ea5e9); transition: width 1s linear; }
    .timer span.low { background: linear-gradient(90deg, #f43f5e, #f97316); }
    .sum { margin-top: 22px; padding: 34px 10px; text-align: center; font-size: 40px; font-weight: 850; letter-spacing: -1px; color: #0f172a; transition: background 0.2s; }
    .sum.ok { background: #ecfdf3; }
    .ans { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 18px; }
    .an { padding: 20px 0; border-radius: 18px; border: 0; font: inherit; font-size: 26px; font-weight: 800; color: #0c4a6e; background: #fff;
      box-shadow: 0 5px 0 #bae6fd, 0 10px 20px rgba(14, 165, 233, 0.12); transition: transform 0.08s; }
    .an:active { transform: translateY(3px); box-shadow: 0 2px 0 #bae6fd; }
    .tally { display: flex; justify-content: center; gap: 18px; margin-top: 22px; font-weight: 750; font-size: 15px; color: #475569; }
    .tally .g { color: #16a34a; } .tally .b { color: #e11d48; }
  `,
})
export class MathPage implements OnDestroy {
  protected rewards = inject(RewardsService);
  protected levels: { key: Level; label: string; emoji: string; hint: string }[] = [
    { key: 'easy', label: 'Easy', emoji: '🐣', hint: '+  −' },
    { key: 'medium', label: 'Medium', emoji: '🦊', hint: '+  −  ×' },
    { key: 'hard', label: 'Hard', emoji: '🦁', hint: '+  −  ×  ÷' },
  ];
  protected level = signal<Level>('easy');
  protected stage = signal<'setup' | 'play' | 'done'>('setup');
  protected sum = signal<Sum>(makeSum('easy'));
  protected left = signal(60);
  protected right = signal(0);
  protected wrong = signal(0);
  protected combo = signal(0);
  protected bestCombo = signal(0);
  protected flash = signal<'' | 'good' | 'bad'>('');
  private timer?: ReturnType<typeof setInterval>;

  ionViewWillEnter() {
    this.rewards.load();
  }

  start() {
    this.right.set(0);
    this.wrong.set(0);
    this.combo.set(0);
    this.bestCombo.set(0);
    this.left.set(60);
    this.sum.set(makeSum(this.level()));
    this.stage.set('play');
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      this.left.update((v) => v - 1);
      if (this.left() <= 0) this.finish();
    }, 1000);
  }

  answer(v: number) {
    if (this.stage() !== 'play') return;
    if (v === this.sum().answer) {
      this.right.update((r) => r + 1);
      this.combo.update((c) => c + 1);
      this.bestCombo.update((b) => Math.max(b, this.combo()));
      this.flash.set('good');
    } else {
      this.wrong.update((w) => w + 1);
      this.combo.set(0);
      this.flash.set('bad');
    }
    setTimeout(() => this.flash.set(''), 300);
    this.sum.set(makeSum(this.level()));
  }

  private async finish() {
    clearInterval(this.timer);
    this.stage.set('done');
    await this.rewards.award('math', this.right() * 5);
  }

  ionViewWillLeave() {
    clearInterval(this.timer);
    if (this.stage() === 'play') this.stage.set('setup');
  }

  ngOnDestroy() {
    clearInterval(this.timer);
  }
}
