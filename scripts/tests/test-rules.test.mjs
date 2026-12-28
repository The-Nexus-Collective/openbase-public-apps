import assert from 'node:assert/strict'
import { test } from 'node:test'
import { realWaits, testShapes } from './test-rules.mjs'

const shapes = (text) => testShapes('x.test.ts', text)

test('a test is measured by its lines, awaited steps, settles and scenarios', () => {
  const [t] = shapes(`describe('orders', () => {
  it('[S1][S2] ships', async () => {
    await client.action('ship', {})
    await client.triggers.settle()
    await settle()
  })
})`)
  assert.deepEqual({ name: t.name, lines: t.lines, awaits: t.awaits, settles: t.settles, scenarios: t.scenarios }, { name: 'orders [S1][S2] ships', lines: 3, awaits: 3, settles: 2, scenarios: 2 })
})

test('it.each is measured like a test, and other calls taking a callback are not tests', () => {
  assert.deepEqual(shapes(`it.each([1, 2])('runs %s', async () => {})\nconst x = item('a', () => {})`).map((t) => t.name), ['runs %s'])
})

test('a real wait counts unless the file fakes the clock or only yields', () => {
  assert.deepEqual(realWaits(`await new Promise((r) => setTimeout(r, 50))`), [1])
  assert.deepEqual(realWaits(`await new Promise((r) => setTimeout(r, 0))`), [])
  assert.deepEqual(realWaits(`vi.useFakeTimers()\nsetTimeout(done, 1000)`), [])
})
