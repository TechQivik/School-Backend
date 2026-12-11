import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Simple horizontal bar list: label, bar, value. */
@Component({
  selector: 'app-bars',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (r of rows(); track r.label) {
      <div class="r">
        <div class="l"><span>{{ r.label }}</span><b>{{ r.text ?? r.value }}</b></div>
        <div class="b"><span [style.width.%]="max() ? (r.value / max()) * 100 : 0" [style.background]="color()"></span></div>
      </div>
    } @empty {
      <div class="none">No data yet.</div>
    }
  `,
  styles: `
    .r + .r { margin-top: 10px; }
    .l { display: flex; justify-content: space-between; font-size: 13.5px; gap: 10px; }
    .l span { color: #334155; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .b { height: 8px; border-radius: 99px; background: #eef2f7; margin-top: 5px; overflow: hidden; }
    .b span { display: block; height: 100%; border-radius: 99px; }
    .none { font-size: 13.5px; color: var(--tq-muted); }
  `,
})
export class BarsComponent {
  readonly rows = input<{ label: string; value: number; text?: string }[]>([]);
  readonly color = input('linear-gradient(90deg,#1ea7ff,#1447e6)');
  protected max = computed(() => Math.max(0, ...this.rows().map((r) => r.value)));
}
