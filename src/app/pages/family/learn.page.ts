import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular';
import { AiService, RewardsService } from '../../core/ai.service';
import { AuthService } from '../../core/auth.service';
import { UiService } from '../../core/ui.service';


interface Game { key: string; title: string; text: string; icon: string; url: string; grad: string; q?: Record<string, string>; }

const TIPS = [
  'Play a little every day to keep your streak alive. Ten minutes a day beats one hour once a week!',
  'Read the question twice before you answer – most mistakes happen when we rush.',
  'Teach a friend what you learnt today. Explaining something is the best way to remember it.',
  'Drink water and take a short walk between study sessions – your brain works better!',
  'Stuck on homework? Try Homework Helper – it explains step by step.',
  'Learn one new English word every day and use it in a sentence.',
  'Practise your times tables for 5 minutes a day and maths gets much faster.',
];

/** Play & Learn hub: points, streak and the learning games. */
@Component({
  selector: 'app-learn',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonContent, IonIcon],
  template: `
    <ion-content [fullscreen]="true">
      <header class="fx-head learnhead">
        <span class="blob b1"></span><span class="blob b2"></span>
        <div class="kicker">Play &amp; Learn</div>
        <h1>Level up every day 🚀</h1>
        <div class="stats">
          <div class="st"><span class="n">{{ rewards.points() }}</span><span class="l"><ion-icon name="star" /> Points</span></div>
          <div class="st"><span class="n">{{ rewards.streak() }}</span><span class="l"><ion-icon name="flame" /> Day streak</span></div>
          <div class="st"><span class="n">{{ level() }}</span><span class="l"><ion-icon name="trophy" /> Level</span></div>
        </div>
        <div class="bar"><span [style.width.%]="progress()"></span></div>
        <div class="next">{{ 100 - (rewards.points() % 100) }} points to level {{ level() + 1 }}</div>
      </header>

      <div class="fx-page">
        @if (ai.enabled()) {
          <a class="daily fx-up" routerLink="/learn/quiz" [queryParams]="{ mode: 'daily' }">
            <span class="de">🏆</span>
            <span class="dt"><b>Daily Challenge</b><small>{{ dailyDone() ? 'Done today ✓ · come back tomorrow for 2× points' : '5 mixed questions · 2× points today' }}</small></span>
            <ion-icon name="chevron-forward-outline" />
          </a>
        }

        <div class="fx-title">AI games <span class="tag ai">✨ Qivi AI</span></div>
        <div class="games">
          @for (g of aiGames; track g.key; let i = $index) {
            <a [class]="'game fx-up d' + ((i % 4) + 1)" [class.locked]="!ai.enabled()" [routerLink]="ai.enabled() ? g.url : null" [queryParams]="g.q || null"
              [style.background]="g.grad" (click)="!ai.enabled() && locked()">
              <span class="gi"><ion-icon [name]="g.icon" /></span>
              <span class="gt">{{ g.title }}</span>
              <span class="gx">{{ g.text }}</span>
              <span class="tags">
                @if (!ai.enabled()) { <span class="tag"><ion-icon name="lock-closed-outline" /> Locked</span> }
                @else if (rewards.best()[g.key]) { <span class="tag">Best {{ rewards.best()[g.key] }}</span> }
              </span>
            </a>
          }
        </div>
        @if (!ai.enabled()) {
          <div class="fx-card note"><ion-icon name="lock-closed-outline" /><div><b>AI games are locked</b><br />They open when the school’s plan includes the <b>AI Assistant</b>.{{ isStaff() ? ' Super Admin → Subscription plans → tick AI_ASSISTANT.' : ' Please ask your school.' }}</div></div>
        }

        <div class="fx-title">Brain games <span class="tag off">Works offline</span></div>
        <div class="games">
          @for (g of offlineGames; track g.key; let i = $index) {
            <a [class]="'game fx-up d' + ((i % 4) + 1)" [routerLink]="g.url" [style.background]="g.grad">
              <span class="gi"><ion-icon [name]="g.icon" /></span>
              <span class="gt">{{ g.title }}</span>
              <span class="gx">{{ g.text }}</span>
              <span class="tags">@if (rewards.best()[g.key]) { <span class="tag">Best {{ rewards.best()[g.key] }}</span> }</span>
            </a>
          }
        </div>

        <div class="fx-card tip fx-up d4">
          <span>💡</span>
          <div><b>Tip of the day</b><br />{{ tip }}</div>
        </div>
      </div>
    </ion-content>
  `,
  styles: `
    .learnhead { background: linear-gradient(135deg, #f97316 0%, #ec4899 55%, #7c3aed 100%); }
    .kicker { font-size: 13px; opacity: 0.85; font-weight: 600; }
    h1 { margin: 4px 0 16px; font-size: 25px; font-weight: 800; letter-spacing: -0.6px; }
    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .st { background: rgba(255, 255, 255, 0.16); border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 16px; padding: 10px; display: flex; flex-direction: column; gap: 2px; }
    .st .n { font-size: 22px; font-weight: 800; }
    .st .l { font-size: 11.5px; opacity: 0.9; display: flex; align-items: center; gap: 4px; }
    .bar { margin-top: 14px; height: 8px; border-radius: 99px; background: rgba(255, 255, 255, 0.25); overflow: hidden; }
    .bar span { display: block; height: 100%; border-radius: 99px; background: #fff; transition: width 0.6s ease; }
    .next { font-size: 12px; margin-top: 6px; opacity: 0.9; }
    .games { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .game { position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 4px; min-height: 168px; padding: 14px; border-radius: 22px; color: #fff; text-decoration: none;
      box-shadow: 0 12px 24px rgba(15, 23, 42, 0.14); }
    .game::after { content: ''; position: absolute; right: -30px; bottom: -30px; width: 100px; height: 100px; border-radius: 50%; background: rgba(255, 255, 255, 0.12); }
    .game:active { transform: scale(0.97); }
    .gi { width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; font-size: 23px; background: rgba(255, 255, 255, 0.2); margin-bottom: 6px; }
    .gt { font-weight: 800; font-size: 16px; }
    .gx { font-size: 12.5px; opacity: 0.92; line-height: 1.35; flex: 1; }
    .tags { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 6px; }
    .tag { font-size: 10.5px; font-weight: 700; padding: 3px 7px; border-radius: 8px; background: rgba(255, 255, 255, 0.22); }
    .note { margin-top: 12px; padding: 14px; font-size: 13px; color: #475569; display: flex; gap: 10px; line-height: 1.45; }
    .note > ion-icon { font-size: 20px; flex: 0 0 20px; color: #7c3aed; }
    .game.locked { filter: grayscale(0.55) brightness(0.95); opacity: 0.8; }
    .tag ion-icon { font-size: 11px; vertical-align: -1px; }
    .fx-title .tag { font-size: 11px; font-weight: 750; padding: 3px 8px; border-radius: 8px; margin-left: 6px; vertical-align: 2px; letter-spacing: 0; text-transform: none; }
    .fx-title .tag.ai { background: #f3efff; color: #6d28d9; }
    .fx-title .tag.off { background: #e0f2fe; color: #0369a1; }
    .daily { display: flex; align-items: center; gap: 12px; margin-top: 18px; padding: 14px 16px; border-radius: 20px; text-decoration: none; color: #fff;
      background: linear-gradient(120deg, #ec4899, #f97316); box-shadow: 0 12px 24px rgba(236, 72, 153, 0.28); }
    .daily .de { font-size: 32px; }
    .daily .dt { flex: 1; display: flex; flex-direction: column; }
    .daily .dt b { font-size: 16px; } .daily .dt small { font-size: 12.5px; opacity: 0.92; }
    .daily ion-icon { font-size: 22px; }
    .tip { margin-top: 14px; padding: 14px; display: flex; gap: 12px; font-size: 13.5px; line-height: 1.45; }
    .tip > span { font-size: 26px; }
  `,
})
export class LearnPage {
  protected ai = inject(AiService);
  protected rewards = inject(RewardsService);
  private auth = inject(AuthService);
  private ui = inject(UiService);
  protected level = computed(() => Math.floor(this.rewards.points() / 100) + 1);
  protected progress = computed(() => this.rewards.points() % 100);
  protected isStaff = computed(() => ['SCHOOL_ADMIN', 'TEACHER'].includes(this.auth.user()?.role || ''));
  protected dailyDone = signal(false);
  protected tip = TIPS[new Date().getDate() % TIPS.length];

  protected aiGames: Game[] = [
    { key: 'quiz', title: 'AI Quiz', text: 'Pick any subject – fresh questions for your class.', icon: 'bulb', url: '/learn/quiz', grad: 'linear-gradient(140deg,#7c3aed,#1447e6)' },
    { key: 'riddles', title: 'Riddle Time', text: 'Brain teasers that make you think.', icon: 'help-circle-outline', url: '/learn/quiz', q: { mode: 'riddles' }, grad: 'linear-gradient(140deg,#0ea5e9,#6366f1)' },
    { key: 'hangman', title: 'Guess the Word', text: 'Guess the letters before the balloons pop!', icon: 'chatbubbles', url: '/learn/hangman', grad: 'linear-gradient(140deg,#8b5cf6,#ec4899)' },
    { key: 'words', title: 'Word Scramble', text: 'Unscramble the letters using the clue.', icon: 'extension-puzzle', url: '/learn/words', grad: 'linear-gradient(140deg,#ec4899,#f97316)' },
    { key: 'vocab', title: 'Word Power', text: 'Meanings, synonyms and opposites.', icon: 'book', url: '/learn/quiz', q: { mode: 'vocab' }, grad: 'linear-gradient(140deg,#10b981,#0ea5e9)' },
    { key: 'gk', title: 'GK Challenge', text: 'India and the world – how much do you know?', icon: 'globe-outline', url: '/learn/quiz', q: { mode: 'gk' }, grad: 'linear-gradient(140deg,#f59e0b,#ef4444)' },
    { key: 'science', title: 'Science Lab', text: 'Plants, animals, our body and space.', icon: 'flask-outline', url: '/learn/quiz', q: { mode: 'science' }, grad: 'linear-gradient(140deg,#22c55e,#14b8a6)' },
    { key: 'helper', title: 'Homework Helper', text: 'Stuck? Qivi explains step by step.', icon: 'school', url: '/learn/helper', grad: 'linear-gradient(140deg,#f59e0b,#f97316)' },
  ];
  protected offlineGames: Game[] = [
    { key: 'math', title: 'Maths Sprint', text: '60 seconds. How many sums can you solve?', icon: 'calculator', url: '/learn/math', grad: 'linear-gradient(140deg,#14b8a6,#0ea5e9)' },
    { key: 'tables', title: 'Times Tables', text: 'Practise any table on a big keypad.', icon: 'grid', url: '/learn/tables', grad: 'linear-gradient(140deg,#6366f1,#06b6d4)' },
    { key: 'memory', title: 'Memory Match', text: 'Flip the cards and find all the pairs.', icon: 'copy-outline', url: '/learn/memory', grad: 'linear-gradient(140deg,#f97316,#facc15)' },
    { key: 'patterns', title: 'Number Patterns', text: 'Find the rule – what comes next?', icon: 'trending-up-outline', url: '/learn/patterns', grad: 'linear-gradient(140deg,#0d9488,#84cc16)' },
  ];

  ionViewWillEnter() {
    this.rewards.load();
    this.rewards.playedToday('daily').then((v) => this.dailyDone.set(v));
  }

  locked() {
    this.ui.toast(this.isStaff() ? 'AI games need the AI Assistant in the school plan (Super Admin → Subscription plans).' : 'AI games are not switched on for your school yet.', 'medium');
  }
}
