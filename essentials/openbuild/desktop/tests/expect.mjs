import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

/** The plugin's modules are CommonJS, as OpenCode's plugin host reads them. */
export const plugin = createRequire(new URL('../plugin/', import.meta.url))

export const expect = (value) => ({
  toBe: (wanted) => assert.strictEqual(value, wanted),
  toEqual: (wanted) => assert.deepEqual(value, wanted),
  toMatchObject: (wanted) => assert.partialDeepStrictEqual(value, wanted),
})
