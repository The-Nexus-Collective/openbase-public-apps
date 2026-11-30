import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { manifest } from './src/manifest'

const openbaseUrl = process.env.VAULT_OPENBASE_URL
const version = process.env.VAULT_VERSION ?? (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version

function emitManifest(): Plugin {
  return {
    name: 'vault-manifest',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: `${JSON.stringify(manifest(version, openbaseUrl), null, 2)}\n` })
    },
  }
}

export default defineConfig({
  base: './',
  publicDir: 'static',
  plugins: [react(), emitManifest()],
  define: openbaseUrl ? { 'import.meta.env.VITE_OPENBASE_URL': JSON.stringify(openbaseUrl) } : {},
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    target: 'chrome116',
    modulePreload: false,
    rollupOptions: {
      input: { popup: 'popup.html', offscreen: 'offscreen.html', menu: 'menu.html', offer: 'offer.html', passkey: 'passkey.html', background: 'src/background.ts' },
      output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
  },
})
