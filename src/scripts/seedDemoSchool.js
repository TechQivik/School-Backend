// Command-line way to make the demo school:  DEMO_PASSWORD=YourPass@123 npm run seed:demo   (optional: DEMO_CODE=DEMO2)
import 'dotenv/config';
import mongoose from 'mongoose';
import { createDemoSchool } from '../demo/demoSchool.js';

if (!process.env.MONGODB_URI) { console.error('MONGODB_URI is not set'); process.exit(1); }
await mongoose.connect(process.env.MONGODB_URI);
try {
  const r = await createDemoSchool({ code: process.env.DEMO_CODE || 'DEMO', password: process.env.DEMO_PASSWORD, onProgress: (s) => console.log('…', s) });
  console.log(JSON.stringify(r, null, 2));
} catch (e) { console.error('Failed:', e.message); process.exitCode = 1; }
await mongoose.disconnect();
