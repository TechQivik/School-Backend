// AI provider layer. One place that talks to the AI vendors, so the rest of the app never changes.
//
// Which AI is used (Cloudflare → school-backend → Settings → Variables and secrets):
//   ANTHROPIC_API_KEY (Secret)  → Claude      (model: ANTHROPIC_MODEL, default claude-haiku-5-5)
//   OPENAI_API_KEY    (Secret)  → OpenAI      (model: OPENAI_MODEL,    default gpt-4o-mini)
//   GEMINI_API_KEY    (Secret)  → Google      (model: GEMINI_MODEL,    default gemini-2.5-flash)
//   (always last)               → Cloudflare Workers AI (free daily allowance, binding "AI")
// Every provider that has a key is tried in that order; if one fails (no credit, outage, bad key) the next one answers.
// AI_PROVIDER=openai (or gemini / anthropic / cloudflare) puts that one first.
import HttpError from '../utils/httpError.js';

let ai = null;
let envVars = {};
export const setAiBinding = (binding, env) => { ai = binding || ai || null; if (env && typeof env === 'object') envVars = env; };
const cfg = (k) => process.env?.[k] || envVars?.[k] || '';

// ---------------------------------------------------------------- Cloudflare Workers AI (free fallback)
// Cloudflare retired @cf/meta/llama-3.1-8b-instruct on 30 May 2026 – keep these lists up to date:
// https://developers.cloudflare.com/workers-ai/models/
export const MODELS = {
  chat: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'],
  json: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'],
  toIndic: '@cf/ai4bharat/indictrans2-en-indic-1B',
};
const JSON_MODE = new Set(['@cf/meta/llama-3.3-70b-instruct-fp8-fast']);
// Workers AI answers in two shapes: the classic { response } and (since late 2026) the OpenAI-style
// { object: 'chat.completion', choices: [{ message: { content } }] }. Read both.
const cfText = (r) => {
  if (typeof r === 'string') return r;
  if (r?.response !== undefined && r?.response !== null) return r.response;
  if (r?.result?.response !== undefined) return r.result.response;
  const c = r?.choices?.[0];
  return c?.message?.content ?? c?.text ?? '';
};

const INDIC = { ta: 'tam_Taml', hi: 'hin_Deva', te: 'tel_Telu', ml: 'mal_Mlym', kn: 'kan_Knda' };
export const LANGS = { en: 'English', ta: 'Tamil', hi: 'Hindi', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada' };

const isQuota = (msg) => /neuron|quota|daily limit|rate limit|429|capacity|exceeded/i.test(msg);
const BUSY = 'The AI assistant is busy or has reached today’s limit. Please try again later.';

class ProviderError extends Error {
  constructor(provider, msg, { quota = false } = {}) { super(`${provider}: ${msg}`); this.provider = provider; this.quota = quota; }
}

// ---------------------------------------------------------------- helpers
const splitSystem = (messages) => ({
  system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'),
  // user/assistant turns, merged so roles alternate and the first one is "user" (Claude and Gemini require that)
  turns: messages.filter((m) => m.role !== 'system').reduce((a, m) => {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    if (!a.length && role === 'assistant') return a;
    if (a.length && a[a.length - 1].role === role) a[a.length - 1].content += `\n\n${m.content}`;
    else a.push({ role, content: String(m.content) });
    return a;
  }, []),
});
const parseJson = (v) => {
  if (v && typeof v === 'object') return v;
  const s = String(v ?? '').replace(/^```(?:json)?|```$/gim, '').trim();
  const found = s.match(/\{[\s\S]*\}/);
  return JSON.parse(found ? found[0] : s);
};
async function post(provider, url, headers, body) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  } catch (e) { throw new ProviderError(provider, `network: ${e?.message || e}`); }
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) {
    const msg = data?.error?.message || data?.error?.type || text.slice(0, 200) || `HTTP ${res.status}`;
    throw new ProviderError(provider, `HTTP ${res.status} ${msg}`, { quota: res.status === 429 });
  }
  return data;
}

// ---------------------------------------------------------------- vendors
const anthropic = {
  name: 'anthropic',
  ok: () => !!cfg('ANTHROPIC_API_KEY'),
  model: () => cfg('ANTHROPIC_MODEL') || 'claude-haiku-5-5',
  async call(messages, { maxTokens, temperature, schema }) {
    const { system, turns } = splitSystem(messages);
    // Newer Claude models (Haiku 5.5 and later) choose their own sampling: sending `temperature` is rejected.
    const body = { model: this.model(), max_tokens: maxTokens, system: system || undefined, messages: turns };
    if (cfg('ANTHROPIC_TEMPERATURE') === 'on') body.temperature = temperature;   // only for older models, if ever needed
    if (schema) { // forced tool call = guaranteed JSON in the requested shape
      body.tools = [{ name: 'answer', description: 'Return the result in this exact structure.', input_schema: schema }];
      body.tool_choice = { type: 'tool', name: 'answer' };
    }
    const d = await post('anthropic', 'https://api.anthropic.com/v1/messages', { 'x-api-key': cfg('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' }, body);
    if (schema) { const t = (d.content || []).find((c) => c.type === 'tool_use'); if (t?.input) return t.input; }
    return (d.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
  },
};
const openai = {
  name: 'openai',
  ok: () => !!cfg('OPENAI_API_KEY'),
  model: () => cfg('OPENAI_MODEL') || 'gpt-4o-mini',
  async call(messages, { maxTokens, temperature, schema }) {
    const body = { model: this.model(), messages, max_completion_tokens: maxTokens };
    if (!/^(gpt-5|o\d)/.test(this.model())) body.temperature = temperature; // reasoning models only accept the default
    if (schema) body.response_format = { type: 'json_schema', json_schema: { name: 'answer', schema, strict: false } };
    const d = await post('openai', 'https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${cfg('OPENAI_API_KEY')}` }, body);
    const out = d.choices?.[0]?.message?.content?.trim() || '';
    return schema ? parseJson(out) : out;
  },
};
const gemini = {
  name: 'gemini',
  ok: () => !!cfg('GEMINI_API_KEY'),
  model: () => cfg('GEMINI_MODEL') || 'gemini-2.5-flash',
  async call(messages, { maxTokens, temperature, schema }) {
    const { system, turns } = splitSystem(messages);
    const body = {
      contents: turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })),
      generationConfig: { maxOutputTokens: maxTokens, temperature, ...(schema ? { responseMimeType: 'application/json' } : {}) },
    };
    const sys = schema ? `${system}\n\nReply ONLY with JSON matching this JSON schema: ${JSON.stringify(schema)}` : system;
    if (sys) body.systemInstruction = { parts: [{ text: sys }] };
    const d = await post('gemini', `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model())}:generateContent`, { 'x-goog-api-key': cfg('GEMINI_API_KEY') }, body);
    const out = (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    return schema ? parseJson(out) : out;
  },
};
const cloudflare = {
  name: 'cloudflare',
  ok: () => !!ai,
  model: () => MODELS.chat[0],
  async call(messages, { maxTokens, temperature, schema, check }) {
    const asPrompt = () => [...messages.slice(0, -1), { ...messages[messages.length - 1], content: `${messages[messages.length - 1].content}\n\nReply ONLY with valid JSON (no other text, no schema, just the data) in this shape: ${JSON.stringify(schema)}` }];
    // Several attempts: JSON mode on the big model, then plain-prompt JSON on the big and the small model.
    const attempts = !schema ? MODELS.chat.map((m) => [m, { messages, max_tokens: maxTokens, temperature }])
      : [...MODELS.json.filter((m) => JSON_MODE.has(m)).map((m) => [m, { messages, max_tokens: maxTokens, temperature, response_format: { type: 'json_schema', json_schema: schema } }]),
        ...MODELS.json.map((m) => [m, { messages: asPrompt(), max_tokens: maxTokens, temperature }])];
    let last;
    for (const [model, input] of attempts) {
      try {
        const r = await ai.run(model, input);
        const v = cfText(r);
        if (v === '' || v == null) throw new Error('empty answer');
        if (!schema) return String(typeof v === 'string' ? v : JSON.stringify(v)).trim();
        const obj = parseJson(v);
        if (check && !check(obj)) throw new Error('answer failed the quality check');
        return obj;
      } catch (err) {
        const msg = String(err?.message || err);
        last = new ProviderError('cloudflare', `${model.split('/').pop()}: ${msg.slice(0, 160)}`, { quota: isQuota(msg) });
        if (last.quota) break; // another Cloudflare model would hit the same daily limit
      }
    }
    throw last;
  },
};
const ALL = { anthropic, openai, gemini, cloudflare };

/** Providers in the order they are tried: AI_PROVIDER first, then the others that have a key, Cloudflare last. */
export function providers() {
  const first = cfg('AI_PROVIDER').toLowerCase();
  const order = [first, 'anthropic', 'openai', 'gemini', 'cloudflare'].filter((n, i, a) => ALL[n] && a.indexOf(n) === i);
  return order.map((n) => ALL[n]).filter((p) => p.ok());
}
export const aiAvailable = () => providers().length > 0;

async function runAll(messages, opts) {
  const list = providers();
  if (!list.length) throw new HttpError(503, 'AI is not available on this server.');
  const errors = [];
  for (const p of list) {
    try {
      const out = await p.call(messages, opts);
      if (opts.schema ? out && typeof out === 'object' : String(out || '').trim()) {
        if (opts.check && !opts.check(out)) { errors.push(`${p.name}: answer failed the quality check`); console.error(`[AI] ${p.name} answer failed the quality check`); continue; }
        return { out, provider: p.name };
      }
      errors.push(`${p.name}: empty answer`);
    } catch (e) {
      // The real reason goes to the Cloudflare logs (Workers → school-backend → Logs).
      console.error(`[AI] ${e?.message || e}`);
      errors.push(String(e?.message || e).slice(0, 160));
      if (e?.quota && p === list[list.length - 1]) throw new HttpError(503, BUSY);
    }
  }
  const e = new HttpError(502, `The AI assistant could not answer right now. Please try again. (${errors[errors.length - 1] || 'no answer'})`);
  e.cause = errors.join(' | ');
  throw e;
}

/** Chat-style text generation. Returns plain text. */
export async function generate(messages, { maxTokens = 600, temperature = 0.4 } = {}) {
  return (await runAll(messages, { maxTokens, temperature })).out.trim();
}

/**
 * Structured generation following `schema` (JSON schema). Returns the parsed object.
 * `check(obj)` may reject a weak answer – then the next provider is asked.
 */
export async function generateJson(messages, schema, { maxTokens = 1500, temperature = 0.6, check } = {}) {
  try {
    return (await runAll(messages, { maxTokens, temperature, schema, check })).out;
  } catch (e) {
    if (e?.statusCode === 503) throw e;
    const err = new HttpError(502, `The AI could not prepare that right now. Please try again.${e?.cause ? ` (${String(e.cause).slice(0, 160)})` : ''}`);
    err.cause = e?.cause;
    throw err;
  }
}

/**
 * Diagnostic: asks every configured AI a tiny question and reports which ones work.
 * GET /api/v1/admin/ai-check (Super Admin) – open it in the browser after signing in on the website.
 */
export async function checkModels() {
  const order = providers().map((p) => p.name);
  const results = [];
  for (const p of Object.values(ALL)) {
    if (!p.ok()) { results.push({ provider: p.name, configured: false }); continue; }
    const t0 = Date.now();
    try {
      const out = await p.call([{ role: 'user', content: 'Reply with the word OK.' }], { maxTokens: 10, temperature: 0 });
      results.push({ provider: p.name, model: p.model(), configured: true, ok: true, ms: Date.now() - t0, sample: String(out).slice(0, 40) });
    } catch (e) {
      results.push({ provider: p.name, model: p.model(), configured: true, ok: false, ms: Date.now() - t0, error: String(e?.message || e).slice(0, 300) });
    }
  }
  // Names only (never values): shows whether the server can see each key.
  const seen = Object.fromEntries(['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'AI_PROVIDER'].map((k) => [k, process.env?.[k] ? 'process.env' : envVars?.[k] ? 'env' : 'missing']));
  return { order, binding: !!ai, seen, results };
}

/**
 * Translate text. With Claude / OpenAI / Gemini configured, that model translates (better Tamil);
 * otherwise English -> Indian languages use IndicTrans2 on Cloudflare.
 */
export async function translate(text, target) {
  const external = providers().some((p) => p.name !== 'cloudflare');
  if (INDIC[target] && !external && ai) {
    try {
      const r = await ai.run(MODELS.toIndic, { text, target_language: INDIC[target] });
      const t = Array.isArray(r?.translations) ? r.translations.map((x) => (typeof x === 'string' ? x : x?.translation ?? x?.text ?? '')).join('\n') : r?.translated_text ?? '';
      if (t.trim()) return t.trim();
    } catch (e) {
      if (isQuota(String(e?.message || e))) throw new HttpError(503, BUSY);
    }
  }
  return generate([
    { role: 'system', content: `You are a precise translator for an Indian school app. Translate the user's text into natural, simple ${LANGS[target] || 'English'} that a parent would understand. Keep names, numbers, dates, amounts and class names exactly as they are. Reply with the translation only.` },
    { role: 'user', content: text },
  ], { maxTokens: 1200, temperature: 0.1 });
}

/**
 * Reads a scanned / image PDF with Claude (needs ANTHROPIC_API_KEY) and returns its text.
 * Used only when the text could not be taken out of the PDF in the browser.
 */
export async function readPdfWithAI(base64, { maxTokens = 8000 } = {}) {
  if (!anthropic.ok()) throw new HttpError(503, 'Reading scanned PDFs needs the Claude AI key (ANTHROPIC_API_KEY) on the server.');
  try {
    const d = await post('anthropic', 'https://api.anthropic.com/v1/messages', { 'x-api-key': cfg('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' }, {
      model: anthropic.model(), max_tokens: maxTokens,
      messages: [{ role: 'user', content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } },
        { type: 'text', text: 'This is a school textbook chapter. Write out all of its teaching text in reading order (headings, paragraphs, definitions, examples, exercises). Keep the original language (English, Tamil, etc.). Skip page numbers, headers/footers and image descriptions. Reply with the text only.' },
      ] }],
    });
    return (d.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
  } catch (e) {
    console.error(`[AI] ${e?.message || e}`);
    throw new HttpError(502, `The AI could not read this PDF. (${String(e?.message || e).slice(0, 140)})`);
  }
}
