import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { IonContent, IonHeader, IonIcon } from '@ionic/angular';
import { AiService, QuizQuestion, RewardsService } from '../../../core/ai.service';
import { FamilyService } from '../../../core/family.service';
import { GameBarComponent } from './game-bar.component';

const SUBJECTS = ['Maths', 'Science', 'English', 'Social Science', 'General Knowledge', 'Computer', 'Tamil'];

/** Every AI question game uses the same AI quiz service with a different subject / style. */
export const QUIZ_MODES: Record<string, { title: string; sub: string; emoji: string; intro: string; subject?: string; topic?: string; grad: string; daily?: boolean }> = {
  quiz: { title: 'AI Quiz', sub: 'Made for your class by Qivi', emoji: '🧠', intro: '', grad: 'linear-gradient(135deg,#7c3aed,#1447e6)' },
  riddles: { title: 'Riddle Time', sub: 'Think smart!', emoji: '🧩', intro: 'Fun riddles and brain teasers. Read carefully – the answer is often hiding in plain sight!',
    subject: 'Riddles and brain teasers', topic: 'fun logic riddles for children, each with one clear answer', grad: 'linear-gradient(135deg,#0ea5e9,#6366f1)' },
  vocab: { title: 'Word Power', sub: 'Grow your English', emoji: '📚', intro: 'Meanings, synonyms and opposites. Learn new English words every day.',
    subject: 'English vocabulary', topic: 'word meanings, synonyms and antonyms', grad: 'linear-gradient(135deg,#10b981,#0ea5e9)' },
  gk: { title: 'GK Challenge', sub: 'India & the world', emoji: '🌏', intro: 'Geography, history, famous people, sports and more.',
    subject: 'General knowledge', topic: 'India and the world: geography, history, famous people, sports and inventions', grad: 'linear-gradient(135deg,#f59e0b,#ef4444)' },
  science: { title: 'Science Lab', sub: 'How things work', emoji: '🔬', intro: 'Plants, animals, our body, space and everyday science.',
    subject: 'Science', topic: 'everyday science, plants, animals, the human body and space', grad: 'linear-gradient(135deg,#22c55e,#14b8a6)' },
  daily: { title: 'Daily Challenge', sub: 'Double points once a day', emoji: '🏆', intro: '5 mixed questions – maths, science, English, GK and logic. Finish it once a day for DOUBLE points!',
    subject: 'Mixed subjects', topic: 'one question each from maths, science, English, general knowledge and logic', grad: 'linear-gradient(135deg,#ec4899,#f97316)', daily: true },
};

/** AI Quiz: pick a subject, answer 5 fresh questions made for the child's class, earn points. */
@Component({
  selector: 'app-quiz',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonContent, IonIcon, GameBarComponent],
  template: `
    <ion-header class="ion-no-border">
      <app-game-bar [title]="m.title" [sub]="stage() === 'play' ? 'Question ' + (i() + 1) + ' of ' + qs().length : m.sub"
        [grad]="m.grad" [score]="stage() === 'play' ? correct() * 10 * mult() : null" />
    </ion-header>
    <ion-content>
      <div class="gm-body">
        @switch (stage()) {
          @case ('setup') {
            @if (mode !== 'quiz') {
              <div class="intro fx-card fx-pop">
                <div class="emo">{{ m.emoji }}</div>
                <b>{{ m.title }}</b>
                <p>{{ m.intro }}</p>
                @if (m.daily) { <span class="dl" [class.done]="doneToday()">{{ doneToday() ? 'Done today ✓ – play again for practice' : '2× points today!' }}</span> }
              </div>
              <button class="gm-cta" [style.background]="m.grad" (click)="start()"><ion-icon name="rocket" /> Start</button>
              @if (err()) { <div class="gm-err">{{ err() }}</div> }
            } @else {
            <div class="gm-h">Choose a subject</div>
            <div class="subs">
              @for (s of subjects; track s) {
                <button class="fx-chip" [class.on]="subject() === s" (click)="subject.set(s)">{{ s }}</button>
              }
            </div>
            <div class="gm-h" style="margin-top: 20px">Topic <small>(optional)</small></div>
            <input class="gm-input" [(ngModel)]="topic" placeholder="e.g. Fractions, Plants, Tenses" maxlength="80" />
            <button class="gm-cta" (click)="start()"><ion-icon name="rocket" /> Start quiz</button>
            @if (err()) { <div class="gm-err">{{ err() }}</div> }
            }
          }
          @case ('loading') {
            <div class="gm-loading"><div class="orb" [style.background]="m.grad"><ion-icon name="sparkles" /></div>Qivi is writing your {{ mode === 'quiz' ? subject() : m.title }} questions…</div>
          }
          @case ('play') {
            @let q = qs()[i()];
            <div class="gm-progress"><span [style.width.%]="((i() + (picked() !== null ? 1 : 0)) / qs().length) * 100"></span></div>
            <div class="qcard fx-card fx-pop">
              <div class="qn">Q{{ i() + 1 }}</div>
              <div class="qt">{{ q.question }}</div>
            </div>
            <div class="opts">
              @for (o of q.options; track $index) {
                <button class="opt fx-up" [class]="'opt fx-up d' + ($index + 1) + ' ' + optState($index)" (click)="choose($index)" [disabled]="picked() !== null">
                  <span class="key">{{ 'ABCD'[$index] }}</span><span class="ot">{{ o }}</span>
                  @if (picked() !== null && $index === q.answerIndex) { <ion-icon name="checkmark" /> }
                  @if (picked() === $index && $index !== q.answerIndex) { <ion-icon name="close" /> }
                </button>
              }
            </div>
            @if (picked() !== null) {
              <div class="explain fx-pop" [class.good]="picked() === q.answerIndex">
                <b>{{ picked() === q.answerIndex ? 'Correct! 🎉' : 'Not quite 🤔' }}</b>
                <div>{{ q.explanation }}</div>
              </div>
              <button class="gm-cta" (click)="next()">{{ i() + 1 < qs().length ? 'Next question' : 'See my score' }} <ion-icon name="arrow-forward-outline" /></button>
            }
          }
          @case ('done') {
            <div class="gm-result fx-card">
              <div class="medal">{{ medal() }}</div>
              <h2>{{ correct() }} / {{ qs().length }} correct</h2>
              <p>{{ cheer() }}</p>
              <div class="pts"><ion-icon name="star" /> +{{ earned() }} points{{ bonus() ? ' (2× daily bonus)' : '' }}</div>
            </div>
            <button class="gm-cta" [style.background]="m.grad" (click)="start()"><ion-icon name="refresh-outline" /> Play again</button>
            @if (mode === 'quiz') { <button class="gm-cta alt" (click)="stage.set('setup')">Change subject</button> }
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .gm-h small { font-weight: 500; color: var(--tq-muted); }
    .subs { display: flex; flex-wrap: wrap; gap: 8px; }
    .intro { padding: 22px; text-align: center; }
    .intro .emo { font-size: 50px; }
    .intro b { font-size: 20px; }
    .intro p { margin: 6px 0 0; color: var(--tq-muted); font-size: 14px; line-height: 1.5; }
    .dl { display: inline-block; margin-top: 12px; padding: 6px 12px; border-radius: 999px; background: #fff7e6; color: #b45309; font-weight: 750; font-size: 13px; }
    .dl.done { background: #ecfdf3; color: #15803d; }
    .qcard { padding: 18px; }
    .qn { display: inline-block; font-size: 12px; font-weight: 800; color: #7c3aed; background: #f3efff; padding: 4px 9px; border-radius: 8px; }
    .qt { margin-top: 10px; font-size: 18px; font-weight: 700; line-height: 1.4; letter-spacing: -0.2px; }
    .opts { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; }
    .opt { display: flex; align-items: center; gap: 12px; text-align: left; padding: 13px 14px; border-radius: 16px; border: 1.5px solid var(--tq-border); background: #fff; font: inherit;
      font-size: 15px; color: var(--tq-text); transition: transform 0.12s, background 0.2s, border-color 0.2s; }
    .opt:active { transform: scale(0.98); }
    .opt:disabled { opacity: 1; }
    .key { width: 30px; height: 30px; flex: 0 0 30px; border-radius: 10px; display: grid; place-items: center; font-weight: 800; font-size: 13px; background: #f1f5f9; color: #475569; }
    .ot { flex: 1; }
    .opt ion-icon { font-size: 22px; }
    .opt.right { background: #ecfdf3; border-color: #22c55e; }
    .opt.right .key { background: #22c55e; color: #fff; }
    .opt.right ion-icon { color: #16a34a; }
    .opt.wrong { background: #fff1f2; border-color: #f43f5e; animation: fxShake 0.35s; }
    .opt.wrong .key { background: #f43f5e; color: #fff; }
    .opt.wrong ion-icon { color: #e11d48; }
    .opt.dim { opacity: 0.55; }
    .explain { margin-top: 14px; padding: 14px; border-radius: 16px; background: #fff7ed; color: #9a3412; font-size: 14px; line-height: 1.5; }
    .explain.good { background: #ecfdf3; color: #166534; }
    .explain b { display: block; margin-bottom: 4px; font-size: 15px; }
  `,
})
export class QuizPage {
  private ai = inject(AiService);
  private rewards = inject(RewardsService);
  private family = inject(FamilyService);
  protected subjects = SUBJECTS;
  protected mode = inject(ActivatedRoute).snapshot.queryParamMap.get('mode') || 'quiz';
  protected m = QUIZ_MODES[this.mode] || QUIZ_MODES['quiz'];
  protected doneToday = signal(false);
  protected earned = signal(0);
  protected bonus = signal(false);
  /** Daily Challenge gives double points the first time each day. */
  protected mult = computed(() => (this.m.daily && !this.doneToday() ? 2 : 1));
  protected subject = signal('Maths');
  protected topic = '';
  protected stage = signal<'setup' | 'loading' | 'play' | 'done'>('setup');
  protected qs = signal<QuizQuestion[]>([]);
  protected i = signal(0);
  protected picked = signal<number | null>(null);
  protected correct = signal(0);
  protected err = signal('');

  protected medal = computed(() => {
    const r = this.correct() / Math.max(1, this.qs().length);
    return r === 1 ? '🏆' : r >= 0.7 ? '🥇' : r >= 0.4 ? '🥈' : '💪';
  });
  protected cheer = computed(() => {
    const r = this.correct() / Math.max(1, this.qs().length);
    return r === 1 ? 'Perfect score! You are a star.' : r >= 0.7 ? 'Great job! Keep it up.' : r >= 0.4 ? 'Good try – practice makes perfect.' : 'Every mistake is a lesson. Try again!';
  });

  ionViewWillEnter() {
    this.family.load();
    if (this.m.daily) this.rewards.playedToday(this.mode).then((v) => this.doneToday.set(v));
  }

  async start() {
    this.err.set('');
    this.stage.set('loading');
    try {
      const r = this.mode === 'quiz'
        ? await this.ai.quiz(this.subject(), this.topic.trim(), 5, this.family.selected()?._id)
        : await this.ai.quiz(this.m.subject!, this.m.topic!, 5, this.family.selected()?._id);
      this.qs.set(r.questions);
      this.i.set(0);
      this.correct.set(0);
      this.picked.set(null);
      this.stage.set('play');
    } catch (e: any) {
      this.err.set(e?.message || 'Could not create the quiz. Please try again.');
      this.stage.set('setup');
    }
  }

  optState(idx: number): string {
    const p = this.picked();
    if (p === null) return '';
    const ans = this.qs()[this.i()].answerIndex;
    if (idx === ans) return 'right';
    if (idx === p) return 'wrong';
    return 'dim';
  }

  choose(idx: number) {
    if (this.picked() !== null) return;
    this.picked.set(idx);
    if (idx === this.qs()[this.i()].answerIndex) this.correct.update((c) => c + 1);
  }

  async next() {
    if (this.i() + 1 < this.qs().length) {
      this.i.update((v) => v + 1);
      this.picked.set(null);
      return;
    }
    this.stage.set('done');
    const pts = this.correct() * 10 * this.mult();
    this.earned.set(pts);
    this.bonus.set(this.mult() > 1);
    await this.rewards.award(this.mode, pts);
    if (this.m.daily) this.doneToday.set(true);
  }
}
