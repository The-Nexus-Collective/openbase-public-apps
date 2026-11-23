import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const editor = dirname(require.resolve('@blocknote/react'))
const shared = (name: string) => dirname(require.resolve(`${name}/package.json`, { paths: [editor] }))

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    proxy: process.env.OPENBASE_DEV_API ? { '/api': process.env.OPENBASE_DEV_API } : undefined,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    fileParallelism: false,
    alias: [
      { find: /^react$/, replacement: `${shared('react')}/index.js` },
      { find: /^react\/jsx-runtime$/, replacement: `${shared('react')}/jsx-runtime.js` },
      { find: /^react\/jsx-dev-runtime$/, replacement: `${shared('react')}/jsx-dev-runtime.js` },
      { find: /^react-dom$/, replacement: `${shared('react-dom')}/index.js` },
      { find: /^react-dom\/client$/, replacement: `${shared('react-dom')}/client.js` },
    ],
  },
})
