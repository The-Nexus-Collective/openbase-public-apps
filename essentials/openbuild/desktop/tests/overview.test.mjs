import { test } from 'node:test'
import { expect, plugin } from './expect.mjs'
import { all, memo } from './screen.mjs'

const { createOverview } = plugin('./overview')
const { createStore } = plugin('./store')

const APP = { slug: 'leave', name: 'Leave', color: 'blue', iconImage: 'sha', published: true }
const ANSWERS = { apps: { build: { canStart: true }, apps: [APP], sites: [] }, icon: 'data:image/png;base64,' }
const signal = () => ({ Connect: () => {}, Fire: () => {}, Version: () => 0 })

/** The overview of one workspace over the real store; `picture.status` is how far its app's own icon is. */
async function setup() {
  const picture = { status: 'loading' }
  const bridge = { signedIn: true, workspaces: [{ tenant: 't', name: 'T', phase: 'ready', revision: 1 }], results: {}, taken: () => {} }
  bridge.request = (op) => ((bridge.results[op] = { ok: true, value: ANSWERS[op] }), op)
  const services = {
    App: { Locale: () => 'en', Route: () => ({ kind: 'home' }), RouteChanged: signal() },
    Contracts: { Use: () => ({ State: () => 'active', Get: () => bridge, Generation: () => 0, Changed: signal() }) },
    I18n: { T: (key) => key },
    Images: { Load: (src) => src, State: () => picture },
    Servers: { Current: () => 'openbase:t' },
    Sessions: { List: () => [], Changed: signal() },
    Store: { Value: () => ({ Get: () => 't' }) },
  }
  globalThis.task = { spawn: (work, ...args) => void work(...args) }
  let slot
  const ctx = { GetService: (name) => services[name], CreateSignal: signal, FocusChanged: signal(), AddSlot: (made) => (slot = made) }
  const store = createStore(ctx)
  createOverview(ctx, store, {})
  const settle = async () => {
    store.heard()
    await new Promise(setImmediate)
  }
  await settle()
  await settle()
  slot.render(memo())
  await settle()
  return { picture, slot }
}

test('the overview is drawn again once an app’s own picture has loaded', async () => {
  const { picture, slot } = await setup()
  const view = memo()
  const loading = slot.render(view)
  expect(all(loading).filter((n) => n.kind === 'image').length).toBe(1)
  expect(slot.render(view)).toBe(loading)
  picture.status = 'loaded'
  expect(slot.render(view) === loading).toBe(false)
})
