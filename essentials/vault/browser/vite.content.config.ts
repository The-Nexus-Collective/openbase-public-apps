import { defineConfig } from 'vite'

const entry = process.env.VAULT_SCRIPT === 'page' ? 'page' : 'content'

export default defineConfig({
  publicDir: false,
  build: {
    target: 'chrome116',
    emptyOutDir: false,
    lib: { entry: `src/${entry}.ts`, formats: ['iife'], name: `vault_${entry}`, fileName: () => `${entry}.js` },
  },
})
