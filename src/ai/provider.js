// AI provider layer (Cloudflare Workers AI). Kept separate so another vendor can be swapped in later.
// The Workers AI binding is handed over by src/worker.js; under plain Node (npm run dev) there is none,
// and AI endpoints answer 503 "AI is not available".
import HttpError from '../utils/httpError.js';

let ai = null;
export const setAiBinding = (binding) => { ai = binding || null; };
export const aiAvailable = () => !!ai;

// Models are tried in order: if Cloudflare retires or rejects one, the next one is used.
// (Cloudflare retired @cf/meta/llama-3.1-8b-instruct on 30 May 2026 – keep these lists up to date:
//  https://developers.cloudflare.com/workers-ai/models/)
export const MODELS = {
  // chat / explanations / translation fallback: cheap & fast first
  chat: ['@cf/meta/llama-3.1-8b-instruct-fast', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fp8'],
  // quizzes / puzzles: llama-3.3-70b supports JSON mode; the 8B fallback is asked for JSON in plain text
  json: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'],
  toIndic: '@cf/ai4bharat/indictrans2-en-indic-1B',
};
// Only these accept response_format (JSON mode); for the others we ask for JSON in the prompt.
const JSON_MODE = new Set(['@cf/meta/llama-3.3-70b-instruct-fp8-fast']);

const INDIC = { ta: 'tam_Taml', hi: 'hin_Deva', te: 'tel_Telu', ml: 'mal_Mlym', kn: 'kan_Knda' };
export const LANGS = { en: 'English', ...{ ta: 'Tamil', hi: 'Hindi', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada' } };

const isQuota = (msg) => /neuron|quota|daily limit|rate limit|429|capacity|exceeded/i.test(msg);

async function run(model, input) {
  if (!ai) throw new HttpError(503, 'AI is not available on this server.');
  try {
    return await ai.run(model, input);
  } catch (err) {
    const msg = String(err?.message || err);
    // The real reason goes to the Cloudflare logs (Workers → school-backend → Logs).
    console.error(`[AI] ${model} failed: ${msg}`);
    if (isQuota(msg)) throw new HttpError(503, 'The AI assistant is busy or has reached today’s limit. Please try again later.');
    // Short reason in brackets so the problem can be seen from the app / browser without opening the logs.
    const e = new HttpError(502, `The AI assistant could not answer right now. Please try again. (${model.split('/').pop()}: ${msg.slice(0, 140)})`);
    e.cause = msg;
    throw e;
  }
}

/** Tries each model in turn; stops early on a quota error (another model would hit the same limit). */
async function runFirst(models, makeInput) {
  let last;
  for (const m of models) {
    try {
      return { model: m, out: await run(m, makeInput(m)) };
    } catch (e) {
      last = e;
      if (e.statusCode === 503) throw e;
    }
  }
  throw last || new HttpError(502, 'The AI assistant could not answer right now. Please try again.');
}

const textOf = (r) => String(typeof r === 'string' ? r : r?.response ?? r?.result?.response ?? '').trim();

/** Chat-style text generation. Returns plain text. */
export async function generate(messages, { maxTokens = 450, temperature = 0.4 } = {}) {
  const { out: r } = await runFirst(MODELS.chat, () => ({ messages, max_tokens: maxTokens, temperature }));
  const out = textOf(r);
  if (!out) throw new HttpError(502, 'The AI assistant could not answer right now. Please try again.');
  return out;
}

/** JSON-mode generation that follows `schema`. Returns the parsed object. */
export async function generateJson(messages, schema, { maxTokens = 1200, temperature = 0.6 } = {}) {
  // Models without JSON mode get the schema in the prompt and must reply with JSON only.
  const plain = [...messages.slice(0, -1), { ...messages[messages.length - 1], content: `${messages[messages.length - 1].content}\n\nReply ONLY with valid JSON (no other text) matching this JSON schema: ${JSON.stringify(schema)}` }];
  let lastErr;
  for (const model of MODELS.json) {
    try {
      const { out: r } = await runFirst([model], (m) => (JSON_MODE.has(m)
        ? { messages, max_tokens: maxTokens, temperature, response_format: { type: 'json_schema', json_schema: schema } }
        : { messages: plain, max_tokens: maxTokens, temperature }));
      let v = r?.response ?? r;
      if (typeof v === 'string') {
        const found = v.match(/\{[\s\S]*\}/);
        v = JSON.parse(found ? found[0] : v);
      }
      if (v && typeof v === 'object') return v;
    } catch (e) {
      lastErr = e;
      if (e?.statusCode === 503) throw e; // daily limit: don't burn more
      if (!(e instanceof HttpError)) console.error(`[AI] ${model} returned unreadable JSON`);
    }
  }
  throw lastErr instanceof HttpError && lastErr.statusCode === 503 ? lastErr
    : new HttpError(502, `The AI could not prepare that right now. Please try again.${lastErr?.cause ? ` (${String(lastErr.cause).slice(0, 140)})` : ''}`);
}

/**
 * Diagnostic: asks every model a tiny question and reports which ones work.
 * GET /api/v1/admin/ai-check (Super Admin) – open it in the browser after signing in on the website.
 */
export async function checkModels() {
  if (!ai) return { binding: false, note: 'No AI binding. Check that wrangler.jsonc has "ai": { "binding": "AI" } and the backend redeployed.' };
  const models = [...new Set([...MODELS.chat, ...MODELS.json, MODELS.toIndic])];
  const results = [];
  for (const m of models) {
    const t0 = Date.now();
    try {
      const input = m === MODELS.toIndic ? { text: 'Hello', target_language: 'tam_Taml' } : { messages: [{ role: 'user', content: 'Say OK' }], max_tokens: 5 };
      const r = await ai.run(m, input);
      results.push({ model: m, ok: true, ms: Date.now() - t0, sample: JSON.stringify(r).slice(0, 80) });
    } catch (err) {
      results.push({ model: m, ok: false, ms: Date.now() - t0, error: String(err?.message || err).slice(0, 300) });
    }
  }
  return { binding: true, results };
}

/** Translate text. English -> Indian languages use IndicTrans2; anything -> English uses the chat model. */
export async function translate(text, target) {
  if (INDIC[target]) {
    try {
      const r = await run(MODELS.toIndic, { text, target_language: INDIC[target] });
      const t = Array.isArray(r?.translations) ? r.translations.map((x) => (typeof x === 'string' ? x : x?.translation ?? x?.text ?? '')).join('\n') : r?.translated_text ?? '';
      if (t.trim()) return t.trim();
    } catch (e) {
      if (e?.statusCode === 503) throw e;
      // translation model unavailable: fall back to the chat model below
    }
    // fall back to the chat model if the translation model returned nothing usable
  }
  return generate([
    { role: 'system', content: `You are a precise translator. Translate the user's text into ${LANGS[target] || 'English'}. Keep names, numbers, dates and amounts exactly as they are. Reply with the translation only.` },
    { role: 'user', content: text },
  ], { maxTokens: 900, temperature: 0.1 });
}
