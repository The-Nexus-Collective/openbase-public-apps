import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: false,
  build: {
    target: 'chrome116',
    emptyOutDir: false,
    lib: { entry: 'src/content.ts', formats: ['iife'], name: 'vaultContent', fileName: () => 'content.js' },
  },
})
