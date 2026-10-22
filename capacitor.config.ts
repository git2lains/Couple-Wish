import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.couplewish.app',
  appName: 'Couple Wish',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // Cleartext HTTP is disabled on purpose: every API request carries the
    // JWT bearer token and the couples' private wishes, memories and secrets.
    // Plaintext traffic could be read or modified by anyone on the network
    // (coffee shop Wi-Fi, hostile ISP, malicious router), so the backend MUST
    // be served over HTTPS.
    cleartext: false,
  },
  android: {
    // Mixed content (HTTPS page loading HTTP resources) is blocked as well.
    allowMixedContent: false,
  },
};

export default config;
