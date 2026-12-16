import 'dotenv/config';
import app from './app.js';
import connectDB from './config/db.js';

const PORT = process.env.PORT || 5000;

connectDB()
  .then(() => {
    app.listen(PORT, () => console.log(`SchoolFlow API [build subscriptions-v2] running on port ${PORT}\nServing code from: ${process.cwd()}`));
  })
  .catch((error) => {
    console.error('Unable to start API:', error.message);
    process.exit(1);
  });
