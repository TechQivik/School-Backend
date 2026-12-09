// AI provider layer (Cloudflare Workers AI). Kept separate so another vendor can be swapped in later.
// The Workers AI binding is handed over by src/worker.js; under plain Node (npm run dev) there is none,
// and AI endpoints answer 503 "AI is not available".
import HttpError from '../utils/httpError.js';

let ai = null;
export const setAiBinding = (binding) => { ai = binding || null; };
export const aiAvailable = () => !!ai;

// Cheap, fast model for chat/explanations; the JSON-mode model for quizzes and puzzles.
export const MODELS = {
  chat: '@cf/meta/llama-3.1-8b-instruct-fp8',
  json: '@cf/meta/llama-3.1-8b-instruct',
  toIndic: '@cf/ai4bharat/indictrans2-en-indic-1B',
};

const INDIC = { ta: 'tam_Taml', hi: 'hin_Deva', te: 'tel_Telu', ml: 'mal_Mlym', kn: 'kan_Knda' };
export const LANGS = { en: 'English', ...{ ta: 'Tamil', hi: 'Hindi', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada' } };

async function run(model, input) {
  if (!ai) throw new HttpError(503, 'AI is not available on this server.');
  try {
    return await ai.run(model, input);
  } catch (err) {
    const msg = String(err?.message || err);
    if (/neuron|quota|limit|429|capacity/i.test(msg)) throw new HttpError(503, 'The AI assistant is busy or has reached today’s limit. Please try again later.');
    if (/JSON Mode couldn't be met/i.test(msg)) throw new HttpError(502, 'The AI could not prepare that right now. Please try again.');
    throw new HttpError(502, 'The AI assistant could not answer right now. Please try again.');
  }
}

/** Chat-style text generation. Returns plain text. */
export async function generate(messages, { maxTokens = 450, temperature = 0.4 } = {}) {
  const r = await run(MODELS.chat, { messages, max_tokens: maxTokens, temperature });
  const text = typeof r === 'string' ? r : r?.response ?? r?.result?.response ?? '';
  const out = String(text).trim();
  if (!out) throw new HttpError(502, 'The AI assistant could not answer right now. Please try again.');
  return out;
}

/** JSON-mode generation that follows `schema`. Returns the parsed object. */
export async function generateJson(messages, schema, { maxTokens = 1200, temperature = 0.6 } = {}) {
  const r = await run(MODELS.json, { messages, max_tokens: maxTokens, temperature, response_format: { type: 'json_schema', json_schema: schema } });
  let v = r?.response ?? r;
  if (typeof v === 'string') {
    const m = v.match(/\{[\s\S]*\}/);
    try { v = JSON.parse(m ? m[0] : v); } catch { throw new HttpError(502, 'The AI could not prepare that right now. Please try again.'); }
  }
  return v;
}

/** Translate text. English -> Indian languages use IndicTrans2; anything -> English uses the chat model. */
export async function translate(text, target) {
  if (INDIC[target]) {
    const r = await run(MODELS.toIndic, { text, target_language: INDIC[target] });
    const t = Array.isArray(r?.translations) ? r.translations.map((x) => (typeof x === 'string' ? x : x?.translation ?? x?.text ?? '')).join('\n') : r?.translated_text ?? '';
    if (t.trim()) return t.trim();
    // fall back to the chat model if the translation model returned nothing usable
  }
  return generate([
    { role: 'system', content: `You are a precise translator. Translate the user's text into ${LANGS[target] || 'English'}. Keep names, numbers, dates and amounts exactly as they are. Reply with the translation only.` },
    { role: 'user', content: text },
  ], { maxTokens: 900, temperature: 0.1 });
}
