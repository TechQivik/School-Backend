import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

export interface Child { _id: string; name: string; admissionNo?: string; rollNo?: string; classId?: string; className?: string; }

/** The children linked to the signed-in parent (or the student themself). Loaded once, refreshable. */
@Injectable({ providedIn: 'root' })
export class FamilyService {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  readonly children = signal<Child[]>([]);
  readonly loaded = signal(false);
  /** The child currently shown on Home / used by the AI (parents with several children can switch). */
  readonly selectedId = signal<string | null>(null);
  readonly selected = computed(() => this.children().find((c) => c._id === this.selectedId()) || this.children()[0] || null);
  select(id: string) {
    this.selectedId.set(id);
  }
  private pending?: Promise<Child[]>;
  private forUser?: string;

  isFamily(): boolean {
    const r = this.auth.user()?.role;
    return r === 'PARENT' || r === 'STUDENT';
  }

  load(force = false): Promise<Child[]> {
    const uid = this.auth.user()?.id;
    if (!this.isFamily()) {
      this.children.set([]);
      this.loaded.set(true);
      return Promise.resolve([]);
    }
    if (!force && this.pending && this.forUser === uid) return this.pending;
    if (this.forUser !== uid) {
      // different person signed in on this phone: never show the previous family's children
      this.children.set([]);
      this.loaded.set(false);
    }
    this.forUser = uid;
    this.pending = this.api
      .get('/school/my-children')
      .then((r) => (r.data.items || []) as Child[])
      .catch(() => [] as Child[])
      .then((items) => {
        this.children.set(items);
        this.loaded.set(true);
        return items;
      });
    return this.pending;
  }

  nameOf(id: unknown): string | null {
    return this.children().find((c) => String(c._id) === String(id))?.name ?? null;
  }
}
