import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  build: { rollupOptions: { input: { index: 'index.html', canvas: 'canvas.html' } } },
  server: {
    proxy: process.env.OPENBASE_DEV_API ? { '/api': process.env.OPENBASE_DEV_API } : undefined,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    fileParallelism: false,
  },
})
