import 'dotenv/config';
import app, { runDueJobs } from './app.js';
import connectDB from './config/db.js';
import { processDueFinanceRecurring } from './controllers/platform-finance.controller.js';

globalThis.__nodeServer = true;
app.set('trust proxy', Number(process.env.TRUST_PROXY || 1));

const PORT = process.env.PORT || 5000;
let jobsRunning = false;

async function tick() {
  if (jobsRunning) return;
  jobsRunning = true;
  try {
    const result = await runDueJobs();
    const count = (result.reminders?.created || 0)
      + (result.extraSessionReminders?.created || 0)
      + (result.delivery?.sent || 0)
      + (result.bus?.driverReminders || 0) + (result.bus?.adminAlerts || 0) + (result.bus?.autoEnded || 0) + (result.bus?.ackReminders || 0);
    if (count) console.log('[jobs]', JSON.stringify(result).slice(0, 300));
  } catch (error) {
    console.error('[jobs]', error.message);
  }
  try {
    const result = await processDueFinanceRecurring();
    if (result.created) console.log('[finance recurring]', JSON.stringify(result));
  } catch (error) {
    console.error('[finance recurring]', error.message);
  } finally {
    jobsRunning = false;
  }
}

connectDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`SchoolFlow API [build subscriptions-v2] running on port ${PORT}`);
      if (process.env.RUN_JOBS !== 'off') {
        setTimeout(tick, 15_000);
        setInterval(tick, 60_000);
      }
    });
  })
  .catch((error) => {
    console.error('Unable to start API:', error.message);
    process.exit(1);
  });
