import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  plugins: [react()],
  // BetterOffice starts its engines in module workers.
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 8000 },
  server: {
    proxy: process.env.OPENBASE_DEV_API ? { '/api': process.env.OPENBASE_DEV_API } : undefined,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    fileParallelism: false,
  },
})
