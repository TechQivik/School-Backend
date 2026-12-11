import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { REF_SOURCES, RefSource } from './modules';

/**
 * Remembers the names of classes, students, subjects, teachers and academic years (id -> "Grade 5 - A"),
 * so every list and details screen can show names instead of long ids. Lists come from the API cache, so it is quick.
 */
@Injectable({ providedIn: 'root' })
export class NamesService {
  private api = inject(ApiService);
  readonly names = signal<Record<string, string>>({});
  private loading = new Map<RefSource, Promise<void>>();

  /** Loads the given lists once (no error if this login may not open a list – the id is shown instead). */
  ensure(sources: Iterable<RefSource>): Promise<void> {
    const jobs = [...new Set(sources)].map((src) => {
      if (!this.loading.has(src)) this.loading.set(src, this.load(src));
      return this.loading.get(src)!;
    });
    return Promise.all(jobs).then(() => undefined);
  }

  /** Call after records were added / renamed so names are fetched again. */
  refresh(src?: RefSource) {
    if (src) this.loading.delete(src);
    else this.loading.clear();
  }

  private async load(src: RefSource) {
    const def = REF_SOURCES[src];
    try {
      const r = this.api.peek(def.path, { limit: 100 }) || (await this.api.get(def.path, { limit: 100 }));
      const add: Record<string, string> = {};
      for (const x of r.data.items || []) add[String(x._id)] = def.label(x);
      this.names.update((n) => ({ ...n, ...add }));
    } catch {
      this.loading.delete(src); // try again next time
    }
  }
}
