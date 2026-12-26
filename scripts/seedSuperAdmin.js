import 'dotenv/config';
import mongoose from 'mongoose';
import User from '../models/User.js';

async function run() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (!process.env.SUPER_ADMIN_EMAIL || !process.env.SUPER_ADMIN_PASSWORD) throw new Error('Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD in .env');
  if (process.env.SUPER_ADMIN_PASSWORD.length < 12) throw new Error('Super Admin password must be at least 12 characters');
  await mongoose.connect(process.env.MONGODB_URI);
  const email = process.env.SUPER_ADMIN_EMAIL.toLowerCase().trim();
  const existing = await User.findOne({ email });
  if (existing) {
    console.log(`A user already exists for ${email}; no changes made.`);
  } else {
    await User.create({
      name: process.env.SUPER_ADMIN_NAME || 'Platform Owner',
      email,
      password: process.env.SUPER_ADMIN_PASSWORD,
      role: 'SUPER_ADMIN',
    });
    console.log(`Super Admin created: ${email}`);
  }
  await mongoose.disconnect();
}
run().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect();
  process.exit(1);
});
