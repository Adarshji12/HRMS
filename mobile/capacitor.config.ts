import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.lrsservices.workforce',
  appName: 'LRS Workforce',
  webDir: 'dist',
  // Native HTTP: requests leave the device directly, so the server's CORS list
  // never needs to know about the app's internal origin.
  plugins: { CapacitorHttp: { enabled: true } },
  android: { allowMixedContent: true },
  server: { androidScheme: 'https', cleartext: true },
}
export default config
