import { defineConfig } from 'vite'
export default defineConfig({
  server: { host: '127.0.0.1', port: 15174, strictPort: true, proxy: { '/api': 'http://127.0.0.1:18081' } },
  preview: { host: '127.0.0.1', port: 15174, strictPort: true, proxy: { '/api': 'http://127.0.0.1:18081' } }
})
