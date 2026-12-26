import mongoose from 'mongoose';

// Cache the connection promise so a warm Worker isolate (or the Node server)
// reuses one connection instead of reconnecting on every request.
let connecting = null;

export default async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (connecting) return connecting;
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');

  mongoose.set('strictQuery', true);
  connecting = mongoose
    .connect(process.env.MONGODB_URI, {
      maxPoolSize: 1,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 8000,
      maxIdleTimeMS: 20000,
    })
    .then((m) => {
      console.log(`MongoDB connected: ${m.connection.name}`);
      return m.connection;
    })
    .catch((err) => {
      connecting = null; // allow a retry on the next request
      throw err;
    });
  return connecting;
}
