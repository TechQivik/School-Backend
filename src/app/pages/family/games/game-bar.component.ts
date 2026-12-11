import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { NavController } from '@ionic/angular';
import { IonIcon } from '@ionic/angular';

/** Coloured top bar for the learning games, with back button and live score. */
@Component({
  selector: 'app-game-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonIcon],
  template: `
    <div class="gb" [style.background]="grad()">
      <button class="back" (click)="back()" aria-label="Back"><ion-icon name="chevron-back-outline" /></button>
      <div class="t"><b>{{ title() }}</b>@if (sub()) {<small>{{ sub() }}</small>}</div>
      @if (score() !== null) { <span class="sc"><ion-icon name="star" /> {{ score() }}</span> }
    </div>
  `,
  styles: `
    .gb { display: flex; align-items: center; gap: 10px; padding: calc(10px + env(safe-area-inset-top)) 14px 14px; color: #fff; }
    .back { width: 40px; height: 40px; border-radius: 13px; border: 0; color: #fff; font-size: 21px; display: grid; place-items: center; background: rgba(255, 255, 255, 0.18); }
    .t { flex: 1; display: flex; flex-direction: column; }
    .t b { font-size: 17px; }
    .t small { font-size: 12px; opacity: 0.85; }
    .sc { display: inline-flex; align-items: center; gap: 5px; padding: 8px 12px; border-radius: 12px; background: rgba(255, 255, 255, 0.2); font-weight: 800; font-size: 14px; }
  `,
})
export class GameBarComponent {
  private nav = inject(NavController);
  readonly title = input.required<string>();
  readonly sub = input<string>('');
  readonly grad = input<string>('var(--fx-ai)');
  readonly score = input<number | null>(null);
  back() {
    this.nav.navigateBack('/learn');
  }
}
