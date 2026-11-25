import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { build } from 'esbuild'

rmSync('dist', { recursive: true, force: true })
mkdirSync('dist')
await build({
  entryPoints: ['src/background.ts', 'src/main-world.ts', 'src/relay.ts', 'src/confirm.ts'],
  bundle: true,
  format: 'iife',
  target: 'chrome116',
  outdir: 'dist',
  logLevel: 'warning',
})
cpSync('static', 'dist', { recursive: true })
