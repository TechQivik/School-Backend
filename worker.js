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

function withCloudflareLocation(request) {
  const fields = {
    'x-schoolflow-cf-city': request.cf?.city,
    'x-schoolflow-cf-region': request.cf?.region,
    'x-schoolflow-cf-country': request.cf?.country,
  };
  const headers = new Headers(request.headers);
  headers.delete('x-schoolflow-client-ip');
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) headers.set('x-schoolflow-client-ip', clientIp);
  for (const [name, value] of Object.entries(fields)) {
    // Never accept client-supplied location values; populate them only from Cloudflare metadata.
    headers.delete(name);
    if (typeof value === 'string' && value) headers.set(name, value);
  }
  return new Request(request, { headers });
}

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
    return server(env).fetch(withCloudflareLocation(request));
  },
  // Cron runs each minute for five-minute class/session reminders and due phone notifications.
  scheduled(_event, env, ctx) {
    setAiBinding(env.AI, env);
    ctx.waitUntil(server(env).fetch('https://internal/api/v1/internal/push-due', { method: 'POST', headers: { 'x-internal-cron': '1' } })
      .then((r) => r.text()).then((t) => console.log('[cron push]', t.slice(0, 200))).catch((e) => console.error('[cron push]', e.message)));
    ctx.waitUntil(server(env).fetch('https://internal/api/v1/internal/finance-recurring-due', { method: 'POST', headers: { 'x-internal-cron': '1' } })
      .then((r) => r.text()).then((t) => console.log('[cron finance recurring]', t.slice(0, 200))).catch((e) => console.error('[cron finance recurring]', e.message)));
  },
};
