import { Injectable, computed, inject, signal } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

export type Lang = 'en' | 'ta';
export interface QuizQuestion { question: string; options: string[]; answerIndex: number; explanation: string; }
export interface PuzzleWord { word: string; hint: string; }

/** Thin client for the backend AI module plus the user's language choice. */
@Injectable({ providedIn: 'root' })
export class AiService {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  /** True when the school's plan includes the AI module. */
  readonly enabled = computed(() => this.auth.modules().has('AI_ASSISTANT'));
  readonly lang = signal<Lang>('en');
  readonly usage = signal<{ used: number; limit: number } | null>(null);

  constructor() {
    Preferences.get({ key: 'ai_lang' }).then((r) => { if (r.value === 'ta' || r.value === 'en') this.lang.set(r.value); });
  }

  async setLang(l: Lang) {
    this.lang.set(l);
    await Preferences.set({ key: 'ai_lang', value: l });
  }

  private track<T extends { usage?: { used: number; limit: number } }>(d: T): T {
    if (d?.usage) this.usage.set(d.usage);
    return d;
  }

  async chat(message: string, history: { role: 'user' | 'assistant'; content: string }[], childId?: string): Promise<string> {
    const r = await this.api.post('/school/ai/chat', { message, history, childId, language: this.lang() === 'ta' ? 'ta' : undefined });
    return this.track(r.data).reply;
  }

  async homeworkHelp(question: string, homeworkId?: string, childId?: string): Promise<string> {
    const r = await this.api.post('/school/ai/homework-help', { question, homeworkId, childId });
    return this.track(r.data).reply;
  }

  async translate(text: string, target: 'ta' | 'en' | 'hi'): Promise<string> {
    const r = await this.api.post('/school/ai/translate', { text, target });
    return this.track(r.data).translation;
  }

  async dailySummary(childId?: string, refresh = false): Promise<string> {
    const r = await this.api.request('/school/ai/daily-summary', { query: { childId, language: this.lang(), refresh: refresh ? 1 : undefined } });
    return r.data.summary;
  }

  async quiz(subject: string, topic: string, count: number, childId?: string): Promise<{ questions: QuizQuestion[]; level: string }> {
    const r = await this.api.post('/school/ai/quiz', { subject, topic, count, childId });
    return this.track(r.data);
  }

  async wordPuzzle(topic: string, childId?: string): Promise<{ words: PuzzleWord[]; level: string }> {
    const r = await this.api.post('/school/ai/word-puzzle', { topic, count: 6, childId });
    return this.track(r.data);
  }

  async loadUsage() {
    try {
      const r = await this.api.request('/school/ai/usage');
      this.usage.set(r.data);
    } catch { /* AI not enabled */ }
  }
}

/** Learning points and daily streak, kept on the phone per user. */
@Injectable({ providedIn: 'root' })
export class RewardsService {
  private auth = inject(AuthService);
  readonly points = signal(0);
  readonly streak = signal(0);
  readonly best = signal<Record<string, number>>({});
  private key = () => `rewards:${this.auth.user()?.id || 'guest'}`;

  async load() {
    const v = (await Preferences.get({ key: this.key() })).value;
    const d = v ? JSON.parse(v) : {};
    this.points.set(d.points || 0);
    this.best.set(d.best || {});
    const today = new Date().toDateString(), yesterday = new Date(Date.now() - 864e5).toDateString();
    this.streak.set(d.lastDay === today || d.lastDay === yesterday ? d.streak || 0 : 0);
  }

  /** True if this game was already finished today (used for the once-a-day bonus). */
  async playedToday(game: string): Promise<boolean> {
    const v = (await Preferences.get({ key: this.key() })).value;
    const d = v ? JSON.parse(v) : {};
    return d.daily?.[game] === new Date().toDateString();
  }

  /** Adds points for a finished game and keeps the daily streak going. */
  async award(game: string, score: number) {
    const v = (await Preferences.get({ key: this.key() })).value;
    const d = v ? JSON.parse(v) : {};
    const today = new Date().toDateString(), yesterday = new Date(Date.now() - 864e5).toDateString();
    d.streak = d.lastDay === today ? d.streak || 1 : d.lastDay === yesterday ? (d.streak || 0) + 1 : 1;
    d.lastDay = today;
    d.points = (d.points || 0) + score;
    d.best = { ...(d.best || {}), [game]: Math.max(d.best?.[game] || 0, score) };
    d.daily = { ...(d.daily || {}), [game]: today };
    await Preferences.set({ key: this.key(), value: JSON.stringify(d) });
    this.points.set(d.points);
    this.streak.set(d.streak);
    this.best.set(d.best);
  }
}
