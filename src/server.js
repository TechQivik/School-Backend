import 'dotenv/config';
import app, { runDueJobs } from './app.js';
import connectDB from './config/db.js';

// Running as a normal Node server (Hostinger, VPS, your computer) – not as a Cloudflare Worker.
globalThis.__nodeServer = true;
// Hostinger puts one proxy in front of the app; it adds the visitor's IP to X-Forwarded-For.
// Only that hop is trusted, so nobody can fake their IP to dodge the login limit.
app.set('trust proxy', Number(process.env.TRUST_PROXY || 1));

const PORT = process.env.PORT || 5000;

// Every minute: class / extra-session reminders and due phone notifications
// (on Cloudflare a cron trigger does this; here the server does it itself).
// Set RUN_JOBS=off if a second copy of the server runs, so reminders are not sent twice.
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const r = await runDueJobs();
    const n = (r.reminders?.created || 0) + (r.extraSessionReminders?.created || 0) + (r.delivery?.sent || 0);
    if (n) console.log('[jobs]', JSON.stringify(r).slice(0, 300));
  } catch (e) { console.error('[jobs]', e.message); }
  finally { running = false; }
}

connectDB()
  .then(() => {
    app.listen(PORT, () => console.log(`SchoolFlow API [build subscriptions-v2] running on port ${PORT}`));
    if (process.env.RUN_JOBS !== 'off') { setTimeout(tick, 15000); setInterval(tick, 60000); }
  })
  .catch((error) => {
    console.error('Unable to start API:', error.message);
    process.exit(1);
  });
