import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  plugins: [react()],
  // One React for the app and the SDK it links (file:), or hooks run against a second copy.
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    proxy: process.env.OPENBASE_DEV_API ? { '/api': process.env.OPENBASE_DEV_API } : undefined,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    fileParallelism: false,
  },
})
