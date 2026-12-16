// Cloudflare Workers entry point.
//
// Why a Durable Object: Workers do not allow a database connection opened in one request
// to be reused by the next request ("Cannot perform I/O on behalf of a different request").
// A Durable Object is allowed to keep it, so every API request is passed to one
// Durable Object ("ApiServer") that runs the Express app and holds the MongoDB connection.
import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import app from './app.js';
import { setAiBinding } from './ai/provider.js';

const PORT = 8787;
app.listen(PORT);

export class ApiServer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    setAiBinding(env.AI, env); // Workers AI + API keys (ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY), used by src/ai
  }

  fetch(request) {
    setAiBinding(this.env.AI, this.env); // re-read on every request, so a newly added secret is picked up at once
    return handleAsNodeRequest(PORT, request);
  }
}

const server = (env) => env.API_SERVER.get(env.API_SERVER.idFromName('main'), { locationHint: 'apac' });

export default {
  fetch(request, env) {
    setAiBinding(env.AI, env);
    // Internal paths (cron jobs) cannot be called from the internet.
    if (new URL(request.url).pathname.startsWith('/api/v1/internal/')) return new Response('Not found', { status: 404 });
    // One shared instance. locationHint 'apac' places it near the MongoDB Atlas Mumbai cluster.
    return server(env).fetch(request);
  },
  // Cron (wrangler.jsonc "triggers"): every 15 minutes send phone notifications whose From date has come
  // (fee due reminders, scheduled notices). Does nothing until the Firebase secrets are added.
  scheduled(_event, env, ctx) {
    setAiBinding(env.AI, env);
    ctx.waitUntil(server(env).fetch('https://internal/api/v1/internal/push-due', { method: 'POST', headers: { 'x-internal-cron': '1' } })
      .then((r) => r.text()).then((t) => console.log('[cron push]', t.slice(0, 200))).catch((e) => console.error('[cron push]', e.message)));
  },
};
