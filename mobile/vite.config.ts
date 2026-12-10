import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  base: './',
  // Dev only: lets the browser talk to the local API on the same origin.
  server: { host: true, port: 5174, proxy: { '/api': { target: 'http://127.0.0.1:8010', changeOrigin: false } } },
})
