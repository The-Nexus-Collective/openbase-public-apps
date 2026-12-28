import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loopCalls } from '../essentials/loop-calls.mjs'

const lines = (body) => loopCalls('x.ts', `async function run(ctx, ids) {\n${body}\n}`)

test('a platform call in a loop or an iterating callback is found once per chain', () => {
  assert.deepEqual(lines(`for (const id of ids) await ctx.db.collection('x').get(id)`), [2])
  assert.deepEqual(lines(`await Promise.all(ids.map((id) => ctx.db.collection('x').get(id).catch(() => null)))`), [2])
})

test('loops that step a page or walk a cursor, and functions only defined in a loop, are fine', () => {
  assert.deepEqual(lines(`for (let i = 0; i < ids.length; i += 50) await ctx.db.atomic({ operations: [] })`), [])
  assert.deepEqual(lines(`let cursor = null\ndo { const page = await ctx.db.collection('x').page({ cursor }); cursor = page.next } while (cursor)`), [])
  assert.deepEqual(lines(`for (const id of ids) { const read = () => ctx.db.collection('x').get(id) }`), [])
})

test('one list before the loop is not a call in the loop', () => {
  assert.deepEqual(lines(`const rows = await ctx.db.collection('x').list({ where: { id: { in: ids } } })\nfor (const r of rows) total += r.n`), [])
})
