import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { RewardsService } from '../../../core/ai.service';
import { GameBarComponent } from './game-bar.component';

/** Times Tables: pick a table (or mixed), type the answers on a big keypad. Works offline. */
@Component({
  selector: 'app-tables',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar title="Times Tables" [sub]="stage() === 'play' ? 'Question ' + (n() + 1) + ' of 10' : 'Practise multiplication'" grad="linear-gradient(135deg,#6366f1,#06b6d4)"
        [score]="stage() === 'play' ? right() : null" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @switch (stage()) {
          @case ('setup') {
            <div class="gm-h">Which table?</div>
            <div class="tbl">
              @for (t of tables; track t) { <button class="t" [class.on]="table() === t" (click)="table.set(t)">{{ t === 0 ? 'Mix' : t }}</button> }
            </div>
            <button class="gm-cta cool" (click)="start()"><ion-icon name="flash" /> Start</button>
          }
          @case ('play') {
            <div class="gm-progress"><span style="background:linear-gradient(90deg,#6366f1,#06b6d4)" [style.width.%]="n() * 10"></span></div>
            <div class="q fx-card" [class.fx-shake]="flash() === 'bad'" [class.ok]="flash() === 'good'">
              <div class="sum">{{ a() }} × {{ b() }} =</div>
              <div class="ans">{{ typed() || '?' }}</div>
              @if (flash() === 'bad') { <div class="fix">{{ a() }} × {{ b() }} = {{ a() * b() }}</div> }
            </div>
            <div class="pad">
              @for (k of pad; track k) {
                <button class="k" [class.go]="k === 'OK'" [class.del]="k === '⌫'" (click)="press(k)">{{ k }}</button>
              }
            </div>
          }
          @case ('done') {
            <div class="gm-result fx-card">
              <div class="medal">{{ right() === 10 ? '🏆' : right() >= 7 ? '🥇' : right() >= 4 ? '🥈' : '💪' }}</div>
              <h2>{{ right() }} / 10 correct</h2>
              <p>{{ table() ? table() + ' times table' : 'Mixed tables' }}</p>
              <div class="pts"><ion-icon name="star" /> +{{ right() * 5 }} points</div>
            </div>
            <button class="gm-cta cool" (click)="start()"><ion-icon name="refresh-outline" /> Play again</button>
            <button class="gm-cta alt" (click)="stage.set('setup')">Change table</button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .cool { background: linear-gradient(135deg, #6366f1, #06b6d4) !important; box-shadow: 0 12px 24px rgba(99, 102, 241, 0.28) !important; }
    .tbl { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    .t { height: 52px; border-radius: 14px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit; font-size: 18px; font-weight: 800; color: var(--tq-text); }
    .t.on { border-color: #6366f1; background: #eef2ff; color: #4338ca; }
    .q { padding: 24px 10px; text-align: center; transition: background 0.2s; }
    .q.ok { background: #ecfdf3; }
    .sum { font-size: 34px; font-weight: 850; letter-spacing: -0.5px; color: #1e1b4b; }
    .ans { margin-top: 6px; font-size: 38px; font-weight: 900; color: #4338ca; min-height: 46px; }
    .fix { font-size: 14px; color: #dc2626; font-weight: 700; }
    .pad { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 16px; }
    .k { height: 58px; border-radius: 16px; border: 0; font: inherit; font-size: 24px; font-weight: 800; color: #1e1b4b; background: #fff; box-shadow: 0 4px 0 #c7d2fe; }
    .k:active { transform: translateY(3px); box-shadow: 0 1px 0 #c7d2fe; }
    .k.go { background: linear-gradient(135deg, #6366f1, #06b6d4); color: #fff; box-shadow: 0 4px 0 #3730a3; font-size: 19px; }
    .k.del { color: #64748b; }
  `,
})
export class TablesPage {
  private rewards = inject(RewardsService);
  protected tables = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20];
  protected pad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'];
  protected table = signal(2);
  protected stage = signal<'setup' | 'play' | 'done'>('setup');
  protected a = signal(2);
  protected b = signal(2);
  protected n = signal(0);
  protected right = signal(0);
  protected typed = signal('');
  protected flash = signal<'' | 'good' | 'bad'>('');
  private used = new Set<string>();
  private wait = false;

  start() {
    this.n.set(0);
    this.right.set(0);
    this.used.clear();
    this.next();
    this.stage.set('play');
  }

  private next() {
    const rnd = (x: number, y: number) => x + Math.floor(Math.random() * (y - x + 1));
    let a = 0, b = 0, key = '';
    for (let tries = 0; tries < 30; tries++) {
      a = this.table() || rnd(2, 12);
      b = rnd(1, 12);
      key = `${a}x${b}`;
      if (!this.used.has(key)) break;
    }
    this.used.add(key);
    this.a.set(a);
    this.b.set(b);
    this.typed.set('');
  }

  press(k: string) {
    if (this.wait) return;
    if (k === '⌫') return this.typed.update((t) => t.slice(0, -1));
    if (k !== 'OK') return this.typed.update((t) => (t.length < 4 ? t + k : t));
    if (!this.typed()) return;
    const ok = Number(this.typed()) === this.a() * this.b();
    if (ok) this.right.update((r) => r + 1);
    this.flash.set(ok ? 'good' : 'bad');
    this.wait = true;
    setTimeout(async () => {
      this.flash.set('');
      this.wait = false;
      if (this.n() + 1 >= 10) {
        this.stage.set('done');
        await this.rewards.award('tables', this.right() * 5);
      } else {
        this.n.update((v) => v + 1);
        this.next();
      }
    }, ok ? 450 : 1300);
  }
}
