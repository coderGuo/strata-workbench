import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    port: 5173,
    proxy: { '/api': process.env.STRATA_API || 'http://127.0.0.1:8000' },
  },
  build: { chunkSizeWarningLimit: 1500 },
})
