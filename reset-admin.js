import 'dotenv/config';
import mongoose from 'mongoose';
import User from './src/models/User.js';

await mongoose.connect(process.env.MONGODB_URI);
const users = await User.find({}, 'email role').lean();
console.log('Users in DB:', users);
const r = await User.deleteMany({ role: 'SUPER_ADMIN' });
console.log('Deleted super admins:', r.deletedCount);
await mongoose.disconnect();