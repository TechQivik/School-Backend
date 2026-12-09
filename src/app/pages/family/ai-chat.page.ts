import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonButtons, IonContent, IonFooter, IonHeader, IonIcon, IonMenuButton, IonToolbar } from '@ionic/angular';
import { AiService } from '../../core/ai.service';
import { AuthService } from '../../core/auth.service';
import { FamilyService } from '../../core/family.service';

interface Msg { role: 'user' | 'assistant'; content: string; tamil?: string; showTa?: boolean; busy?: boolean; error?: boolean; }

/** "Ask Qivi" – the AI assistant chat that knows the child's homework, timetable, fees and notices. */
@Component({
  selector: 'app-ai-chat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonButton, IonContent, IonFooter, IonIcon],
  template: `
    <ion-header class="ion-no-border">
      <ion-toolbar class="aitb">
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <div class="who">
          <span class="ava"><ion-icon name="sparkles" /></span>
          <span><b>Qivi</b><small>{{ busy() ? 'typing…' : 'Your school AI helper' }}</small></span>
        </div>
        <ion-buttons slot="end">
          <ion-button class="lang" (click)="toggleLang()">{{ ai.lang() === 'ta' ? 'தமிழ்' : 'EN' }}</ion-button>
        </ion-buttons>
      </ion-toolbar>
      @if (family.children().length > 1) {
        <div class="kids fx-scroll">
          <span class="for">About</span>
          @for (c of family.children(); track c._id) {
            <button class="fx-chip" [class.on]="c._id === family.selected()?._id" (click)="family.select(c._id)">{{ c.name.split(' ')[0] }}</button>
          }
        </div>
      }
    </ion-header>

    <ion-content #content class="chat">
      <div class="thread">
        @if (!msgs().length) {
          <div class="hero fx-up">
            <div class="big"><ion-icon name="sparkles" /></div>
            <h2>Hi {{ firstName() }}! I’m <span class="fx-ai-text">Qivi</span></h2>
            <p>Ask me about {{ childName() }}’s homework, timetable, fees, exams or school notices – or anything you want to learn.</p>
          </div>
          <div class="sugs">
            @for (s of suggestions(); track s; let i = $index) {
              <button [class]="'sug fx-up d' + ((i % 4) + 1)" (click)="send(s)">{{ s }}</button>
            }
          </div>
        }
        @for (m of msgs(); track $index) {
          <div class="row" [class.me]="m.role === 'user'">
            @if (m.role === 'assistant') { <span class="mini"><ion-icon name="sparkles" /></span> }
            <div class="bub fx-pop" [class.err]="m.error">
              @if (m.busy) {
                <span class="dots"><i></i><i></i><i></i></span>
              } @else {
                <div class="txt">{{ m.showTa && m.tamil ? m.tamil : m.content }}</div>
                @if (m.role === 'assistant' && !m.error) {
                  <div class="tools">
                    <button (click)="translate($index)">
                      <ion-icon name="language-outline" />{{ m.showTa ? 'English' : 'தமிழில்' }}
                    </button>
                  </div>
                }
              }
            </div>
          </div>
        }
      </div>
    </ion-content>

    <ion-footer class="ion-no-border fx-foot">
      @if (ai.usage(); as u) {
        <div class="meter">{{ u.limit - u.used > 0 ? (u.limit - u.used) + ' AI questions left today' : 'Daily AI limit reached – try again tomorrow' }}</div>
      }
      <div class="composer">
        <textarea rows="1" [(ngModel)]="draft" (keydown.enter)="enter($event)" placeholder="Ask Qivi anything…" aria-label="Message" maxlength="1000"></textarea>
        <button class="go" (click)="send()" [disabled]="!draft.trim() || busy()" aria-label="Send"><ion-icon name="send" /></button>
      </div>
    </ion-footer>
  `,
  styles: `
    .aitb { --background: #fff; --border-width: 0; }
    .who { display: flex; align-items: center; gap: 10px; padding-left: 4px; }
    .who b { display: block; font-size: 16px; }
    .who small { font-size: 12px; color: var(--tq-muted); }
    .ava { width: 38px; height: 38px; border-radius: 13px; display: grid; place-items: center; color: #fff; font-size: 19px; background: var(--fx-ai); box-shadow: 0 6px 14px rgba(124, 58, 237, 0.35); }
    .lang { --color: #4f2bd8; font-weight: 700; font-size: 13px; }
    .kids { background: #fff; padding: 0 16px 10px; align-items: center; }
    .for { font-size: 12px; color: var(--tq-muted); margin-right: 2px; }
    .chat { --background: linear-gradient(180deg, #f6f3ff 0%, #f4f7fb 40%); }
    .thread { padding: 16px 14px 20px; display: flex; flex-direction: column; gap: 12px; }
    .hero { text-align: center; padding: 18px 10px 6px; }
    .big { width: 76px; height: 76px; margin: 0 auto 14px; border-radius: 26px; display: grid; place-items: center; font-size: 36px; color: #fff; background: var(--fx-ai);
      box-shadow: 0 16px 30px rgba(124, 58, 237, 0.35); animation: float 4s ease-in-out infinite; }
    @keyframes float { 50% { transform: translateY(-6px); } }
    .hero h2 { margin: 0; font-size: 22px; font-weight: 800; letter-spacing: -0.5px; }
    .hero p { margin: 8px auto 0; max-width: 300px; font-size: 14px; color: var(--tq-muted); line-height: 1.5; }
    .sugs { display: flex; flex-direction: column; gap: 9px; margin-top: 8px; }
    .sug { text-align: left; padding: 13px 15px; border-radius: 16px; border: 1px solid #e4defc; background: #fff; font: inherit; font-size: 14px; color: #3b1d8f; font-weight: 600;
      box-shadow: 0 4px 12px rgba(79, 43, 216, 0.06); }
    .sug:active { transform: scale(0.98); }
    .row { display: flex; gap: 8px; align-items: flex-end; }
    .row.me { justify-content: flex-end; }
    .mini { width: 28px; height: 28px; flex: 0 0 28px; border-radius: 10px; display: grid; place-items: center; color: #fff; font-size: 14px; background: var(--fx-ai); }
    .bub { max-width: 82%; padding: 11px 14px; border-radius: 18px 18px 18px 6px; background: #fff; box-shadow: 0 4px 14px rgba(15, 23, 42, 0.06); font-size: 14.5px; line-height: 1.5; }
    .me .bub { border-radius: 18px 18px 6px 18px; color: #fff; background: linear-gradient(135deg, #1447e6, #4f2bd8); }
    .bub.err { background: #fff1f2; color: #be123c; }
    .txt { white-space: pre-line; word-break: break-word; }
    .tools { margin-top: 8px; display: flex; gap: 6px; }
    .tools button { display: inline-flex; align-items: center; gap: 4px; border: 0; padding: 5px 9px; border-radius: 9px; background: #f3efff; color: #4f2bd8; font: inherit; font-size: 12px; font-weight: 700; }
    .dots { display: inline-flex; gap: 4px; padding: 4px 2px; }
    .dots i { width: 7px; height: 7px; border-radius: 50%; background: #a78bfa; animation: blink 1.2s infinite; }
    .dots i:nth-child(2) { animation-delay: 0.2s; } .dots i:nth-child(3) { animation-delay: 0.4s; }
    @keyframes blink { 0%, 80%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-3px); } }
    .composer { display: flex; gap: 8px; align-items: flex-end; padding: 4px 12px 30px; background: #fff; }
    textarea { flex: 1; resize: none; border: 1px solid #e2e8f0; border-radius: 16px; padding: 11px 14px; font: inherit; font-size: 15px; max-height: 110px; outline: none; background: #f8fafc; }
    textarea:focus { border-color: #a78bfa; background: #fff; }
    .go { width: 46px; height: 46px; border-radius: 15px; border: 0; color: #fff; font-size: 19px; display: grid; place-items: center; background: var(--fx-ai); box-shadow: 0 8px 16px rgba(79, 43, 216, 0.3); }
    .go:disabled { opacity: 0.45; box-shadow: none; }
    .meter { background: #fff; text-align: center; font-size: 11.5px; color: var(--tq-muted); padding: 8px 0 2px; border-top: 1px solid #f1f5f9; }
  `,
})
export class AiChatPage {
  protected ai = inject(AiService);
  protected family = inject(FamilyService);
  private auth = inject(AuthService);
  private content = viewChild<IonContent>('content');

  protected msgs = signal<Msg[]>([]);
  protected busy = signal(false);
  protected draft = '';
  protected firstName = computed(() => (this.auth.user()?.name || '').split(' ')[0]);
  protected childName = computed(() => {
    const c = this.family.selected();
    if (!c) return 'your';
    return this.auth.user()?.role === 'STUDENT' ? 'your' : c.name.split(' ')[0];
  });
  protected suggestions = computed(() => {
    const n = this.auth.user()?.role === 'STUDENT' ? 'my' : `${this.childName()}’s`;
    return [
      `What homework is due for ${n === 'my' ? 'me' : this.childName()}?`,
      `What is ${n} timetable today?`,
      'Are any fees pending?',
      'Give me 3 tips to prepare for exams',
    ];
  });

  ionViewWillEnter() {
    this.family.load().then((k) => { if (!this.family.selectedId() && k[0]) this.family.select(k[0]._id); });
    this.ai.loadUsage();
  }

  enter(ev: Event) {
    const k = ev as KeyboardEvent;
    if (k.shiftKey) return;
    k.preventDefault();
    this.send();
  }

  async send(text?: string) {
    const message = (text ?? this.draft).trim();
    if (!message || this.busy()) return;
    this.draft = '';
    const history = this.msgs().filter((m) => !m.busy && !m.error).slice(-6).map(({ role, content }) => ({ role, content }));
    this.msgs.update((l) => [...l, { role: 'user', content: message }, { role: 'assistant', content: '', busy: true }]);
    this.busy.set(true);
    this.scroll();
    try {
      const reply = await this.ai.chat(message, history, this.family.selected()?._id);
      this.replaceLast({ role: 'assistant', content: reply });
    } catch (e: any) {
      this.replaceLast({ role: 'assistant', content: e?.message || 'Qivi could not answer right now. Please try again.', error: true });
    } finally {
      this.busy.set(false);
      this.scroll();
    }
  }

  async translate(i: number) {
    const m = this.msgs()[i];
    if (!m || m.busy) return;
    if (m.tamil) return this.patch(i, { showTa: !m.showTa });
    this.patch(i, { busy: true });
    try {
      const tamil = await this.ai.translate(m.content, 'ta');
      this.patch(i, { busy: false, tamil, showTa: true });
    } catch {
      this.patch(i, { busy: false });
    }
  }

  async toggleLang() {
    await this.ai.setLang(this.ai.lang() === 'ta' ? 'en' : 'ta');
  }

  private patch(i: number, p: Partial<Msg>) {
    this.msgs.update((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
  }

  private replaceLast(m: Msg) {
    this.msgs.update((l) => [...l.slice(0, -1), m]);
  }

  private scroll() {
    setTimeout(() => this.content()?.scrollToBottom(250), 30);
  }
}
