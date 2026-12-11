import { Injectable } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { API_URL } from './config';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const TOKEN_KEY = 'session_token';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private token: string | null = null;
  private loaded = false;

  /**
   * Last successful GET responses, kept in memory so screens can show data instantly
   * and refresh in the background. Any save/delete clears it so nothing stale is shown after a change.
   */
  private cache = new Map<string, any>();
  private key(path: string, query?: Record<string, any>) {
    const q = Object.entries(query || {}).filter(([, v]) => v !== undefined && v !== null && v !== '').sort(([a], [b]) => a.localeCompare(b));
    return path + '?' + new URLSearchParams(q.map(([k, v]) => [k, String(v)])).toString();
  }
  /** The cached response for this GET, if one exists. */
  peek<T = any>(path: string, query?: Record<string, any>): T | undefined {
    return this.cache.get(this.key(path, query));
  }
  clearCache() {
    this.cache.clear();
  }

  /** Called when the server says the session is no longer valid. */
  onUnauthorized: () => void = () => {};
  /** Called when the school was suspended / has no plan, or the platform is in maintenance. */
  onBlocked: (message: string) => void = () => {};

  async loadToken(): Promise<string | null> {
    if (!this.loaded) {
      this.token = (await Preferences.get({ key: TOKEN_KEY })).value;
      this.loaded = true;
    }
    return this.token;
  }

  async setToken(token: string | null): Promise<void> {
    this.token = token;
    this.cache.clear();
    this.loaded = true;
    if (token) await Preferences.set({ key: TOKEN_KEY, value: token });
    else await Preferences.remove({ key: TOKEN_KEY });
  }

  /** Downloads a file (e.g. invoice PDF) with the signed-in session. Returns the data and the server's file name. */
  async download(path: string, fallbackName = 'download'): Promise<{ blob: Blob; name: string }> {
    await this.loadToken();
    const headers: Record<string, string> = { 'X-Client': 'mobile' };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    let res: Response;
    try {
      res = await fetch(API_URL + path, { headers, credentials: 'include' });
    } catch {
      throw new ApiError('No internet connection. Please check and try again.', 0);
    }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new ApiError(j.message || 'Download failed. Please try again.', res.status);
    }
    const name = (res.headers.get('content-disposition') || '').match(/filename="?([^";]+)"?/)?.[1] || fallbackName;
    return { blob: await res.blob(), name };
  }

  async request<T = any>(path: string, opts: { method?: string; body?: unknown; query?: Record<string, any> } = {}): Promise<T> {
    await this.loadToken();
    const url = new URL(API_URL + path);
    for (const [k, v] of Object.entries(opts.query || {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { 'X-Client': 'mobile' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: opts.method || 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
    } catch {
      throw new ApiError('Cannot reach the server. Check your internet connection.', 0);
    }
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 && this.token && !path.includes('/login')) this.onUnauthorized();
    // School switched off / no live plan / maintenance: the session can't be used any more.
    if (this.token && !path.includes('/login') && (res.status === 503 || (res.status === 403 && /suspended|pending approval|no active subscription|no longer exists|not linked to a school/i.test(json.message || '')))) {
      this.onBlocked(json.message || 'Your school account is not available right now.');
    }
    if (!res.ok) throw new ApiError(json.message || `Request failed (${res.status})`, res.status);
    if ((opts.method || 'GET') !== 'GET') this.cache.clear();
    return json as T;
  }

  async get<T = any>(path: string, query?: Record<string, any>): Promise<T> {
    const r = await this.request<T>(path, { query });
    this.cache.set(this.key(path, query), r);
    return r;
  }
  post<T = any>(path: string, body?: unknown) {
    return this.request<T>(path, { method: 'POST', body: body ?? {} });
  }
  patch<T = any>(path: string, body?: unknown) {
    return this.request<T>(path, { method: 'PATCH', body: body ?? {} });
  }
  put<T = any>(path: string, body?: unknown) {
    return this.request<T>(path, { method: 'PUT', body: body ?? {} });
  }
  delete<T = any>(path: string) {
    return this.request<T>(path, { method: 'DELETE' });
  }
}
