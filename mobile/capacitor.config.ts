import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.lrsservices.workforce',
  appName: 'LRS Workforce',
  webDir: 'dist',
  // Native HTTP: requests leave the device directly, so the server's CORS list
  // never needs to know about the app's internal origin.
  plugins: { CapacitorHttp: { enabled: true } },
  // useLegacyBridge keeps background location updates flowing after 5 minutes in the background
  // (needed by @capacitor-community/background-geolocation for duty-time tracking).
  android: { allowMixedContent: true, useLegacyBridge: true },
  server: { androidScheme: 'https', cleartext: true },
}
export default config
