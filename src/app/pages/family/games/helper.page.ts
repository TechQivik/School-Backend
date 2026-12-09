import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { AiService } from '../../../core/ai.service';
import { ApiService } from '../../../core/api.service';
import { AuthService } from '../../../core/auth.service';
import { FamilyService } from '../../../core/family.service';
import { formatValue } from '../../../core/modules';
import { GameBarComponent } from './game-bar.component';

/** Homework Helper: pick a homework (optional), ask a question, Qivi explains step by step – it guides, it does not just give answers. */
@Component({
  selector: 'app-helper',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar title="Homework Helper" sub="Qivi explains step by step" grad="linear-gradient(135deg,#f59e0b,#ef4444)" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @if (hw().length) {
          <div class="gm-h">Which homework? <small>(optional)</small></div>
          <div class="hws fx-scroll">
            @for (h of hw(); track h._id) {
              <button class="hw" [class.on]="hwId() === h._id" (click)="hwId.set(hwId() === h._id ? '' : h._id)">
                <b>{{ h.title }}</b><small>{{ h.dueDate ? 'Due ' + fmt(h.dueDate) : 'Homework' }}</small>
              </button>
            }
          </div>
        }
        <div class="gm-h" style="margin-top: 14px">Your question</div>
        <textarea class="gm-input" rows="4" [(ngModel)]="question" maxlength="1500"
          placeholder="e.g. How do I find the area of a triangle? / Explain photosynthesis simply"></textarea>
        <div class="egs">
          @for (e of examples; track e) { <button class="fx-chip" (click)="question = e">{{ e }}</button> }
        </div>
        <button class="gm-cta hot" (click)="ask()" [disabled]="busy() || question.trim().length < 3">
          @if (busy()) { Thinking… } @else { <ion-icon name="bulb" /> Explain it to me }
        </button>
        @if (err()) { <div class="gm-err">{{ err() }}</div> }

        @if (answer()) {
          <div class="ans fx-card fx-pop">
            <div class="ah"><span class="ai"><ion-icon name="sparkles" /></span><b>Qivi’s explanation</b>
              <button class="tr" (click)="toggleTamil()" [disabled]="trBusy()"><ion-icon name="language-outline" />{{ showTa() ? 'English' : 'தமிழில்' }}</button>
            </div>
            <div class="at">{{ showTa() && tamil() ? tamil() : answer() }}</div>
            <div class="note">Use this to understand – then try the homework yourself. You’ve got this! 💪</div>
          </div>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .gm-h small { font-weight: 500; color: var(--tq-muted); }
    .hw { flex: 0 0 auto; max-width: 220px; display: flex; flex-direction: column; text-align: left; gap: 2px; padding: 12px 14px; border-radius: 16px; border: 1.5px solid var(--tq-border);
      background: #fff; font: inherit; color: var(--tq-text); }
    .hw b { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hw small { font-size: 12px; color: var(--tq-muted); }
    .hw.on { border-color: #f97316; background: #fff7ed; }
    textarea.gm-input { resize: none; line-height: 1.45; }
    .egs { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .egs .fx-chip { font-size: 12.5px; padding: 7px 11px; }
    .hot { background: linear-gradient(135deg, #f59e0b, #ef4444) !important; box-shadow: 0 12px 24px rgba(239, 68, 68, 0.25) !important; }
    .ans { margin-top: 20px; padding: 16px; }
    .ah { display: flex; align-items: center; gap: 10px; }
    .ah b { flex: 1; }
    .ai { width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center; color: #fff; background: var(--fx-ai); }
    .tr { display: inline-flex; align-items: center; gap: 4px; border: 0; padding: 6px 10px; border-radius: 10px; background: #f3efff; color: #4f2bd8; font: inherit; font-size: 12px; font-weight: 700; }
    .at { margin-top: 12px; white-space: pre-line; font-size: 15px; line-height: 1.6; }
    .note { margin-top: 14px; padding: 10px 12px; border-radius: 12px; background: #fff7ed; color: #9a3412; font-size: 12.5px; }
  `,
})
export class HelperPage {
  private ai = inject(AiService);
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private family = inject(FamilyService);
  protected fmt = formatValue;
  protected question = '';
  protected hwId = signal('');
  protected busy = signal(false);
  protected err = signal('');
  protected answer = signal('');
  protected tamil = signal('');
  protected showTa = signal(false);
  protected trBusy = signal(false);
  private all = signal<any[]>([]);
  protected examples = ['Explain fractions simply', 'What is photosynthesis?', 'How to write a good essay?'];

  protected hw = computed(() => {
    const c = this.family.selected();
    const now = new Date(new Date().toDateString()).getTime();
    return this.all().filter((h) => (!c || String(h.classId) === String(c.classId)) && (!h.dueDate || new Date(h.dueDate).getTime() >= now)).slice(0, 10);
  });

  async ionViewWillEnter() {
    await this.family.load();
    if (this.auth.modules().has('HOMEWORK')) {
      this.api.get('/school/homework', { limit: 50 }).then((r) => this.all.set(r.data.items || [])).catch(() => {});
    }
  }

  async ask() {
    this.err.set('');
    this.busy.set(true);
    this.answer.set('');
    this.tamil.set('');
    this.showTa.set(false);
    try {
      this.answer.set(await this.ai.homeworkHelp(this.question.trim(), this.hwId() || undefined, this.family.selected()?._id));
    } catch (e: any) {
      this.err.set(e?.message || 'Qivi could not help right now. Please try again.');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleTamil() {
    if (this.tamil()) return this.showTa.update((v) => !v);
    this.trBusy.set(true);
    try {
      this.tamil.set(await this.ai.translate(this.answer(), 'ta'));
      this.showTa.set(true);
    } catch { /* ignore */ } finally {
      this.trBusy.set(false);
    }
  }
}
