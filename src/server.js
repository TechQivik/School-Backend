import 'dotenv/config';
import app from './app.js';
import connectDB from './config/db.js';

const PORT = process.env.PORT || 5000;

connectDB()
  .then(() => {
    app.listen(PORT, () => console.log(`SchoolFlow API running on port ${PORT}`));
  })
  .catch((error) => {
    console.error('Unable to start API:', error.message);
    process.exit(1);
  });
