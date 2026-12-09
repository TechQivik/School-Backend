import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.techqivik.smartschool',
  appName: 'Smart School AI',
  webDir: 'www',
  android: {
    // Loads the app from https://localhost inside the phone (this origin is allowed by the backend CORS list).
  },
};

export default config;
