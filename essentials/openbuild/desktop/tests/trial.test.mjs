import { describe, test } from 'node:test'
import { expect, plugin } from './expect.mjs'

const { createTrial, linkTo } = plugin('./trial')

const HOUR = 3_600_000
const bundle = (id, slugs) => ({ key: `bundle:${id}`, whole: { bundle: id }, parts: slugs.map((slug) => ({ slug, name: slug.toUpperCase() })) })
const result = (n, expiresAt = HOUR) => ({
  sandbox: { id: `s${n}`, expiresAt: new Date(expiresAt).toISOString() },
  parts: [
    { slug: 'stock', kind: 'app', links: { admin: `stock-admin-${n}`, employee: `stock-employee-${n}` } },
    { slug: 'shop', kind: 'site', links: { visitor: `shop-visitor-${n}` } },
  ],
})
const settle = () => new Promise((done) => setImmediate(done))

function setup(target, answer = result, built = true) {
  const log = { runs: 0, failures: 0, time: 0, seen: { target, tenant: 't', shown: true, built } }
  const trial = createTrial({
    run: async () => {
      const next = answer(++log.runs)
      if (next instanceof Error) throw next
      return next
    },
    fail: () => void log.failures++,
    changed: () => {},
    spawn: (work) => void work(),
    later: () => () => {},
    now: () => log.time,
  })
  const look = (more = {}) => trial.look((log.seen = { ...log.seen, ...more }))
  look()
  return { trial, look, log }
}

test('without a chat, an app opens as an admin and a website as its visitor', () => {
  expect(linkTo(result(1), 'stock')).toBe('stock-admin-1')
  expect(linkTo(result(1), 'shop')).toBe('shop-visitor-1')
  expect(linkTo(result(1), 'orders')).toBe(undefined)
})

describe('the preview in a test environment', () => {
  test('another part and another person stay in the same environment', async () => {
    const { trial, log } = setup(bundle('x', ['stock', 'shop']))
    await settle()
    expect(trial.url()).toBe('stock-admin-1')
    trial.pick({ slug: 'shop' })
    expect(trial.url()).toBe('shop-visitor-1')
    trial.pick({ slug: 'stock' })
    trial.pick({ person: 'employee' })
    expect([trial.url(), log.runs]).toEqual(['stock-employee-1', 1])
  })

  test('a finished turn opens the newest builds, on the part the person was on', async () => {
    const { trial } = setup(bundle('x', ['stock', 'shop']))
    await settle()
    trial.pick({ slug: 'shop' })
    trial.outdate()
    await settle()
    expect(trial.url()).toBe('shop-visitor-2')
  })

  test('a turn that ends while the preview is closed starts nothing', async () => {
    const { trial, look, log } = setup(bundle('x', ['stock']))
    await settle()
    look({ shown: false })
    trial.outdate()
    await settle()
    expect([log.runs, trial.state()]).toEqual([1, 'off'])
  })

  test('opening it again after such a turn shows the newest builds', async () => {
    const { trial, look } = setup(bundle('x', ['stock']))
    await settle()
    look({ shown: false })
    trial.outdate()
    look({ shown: true })
    await settle()
    expect(trial.url()).toBe('stock-admin-2')
  })

  test('one that was still starting when such a turn ended is not shown with the builds of before', async () => {
    const { trial, look, log } = setup(bundle('x', ['stock']))
    look({ shown: false })
    trial.outdate()
    await settle()
    look({ shown: true })
    await settle()
    expect([trial.url(), log.runs]).toEqual(['stock-admin-2', 2])
  })

  test('an app the others need is there under its own name', async () => {
    const { trial } = setup(bundle('x', ['stock']), (n) => ({ ...result(n), parts: result(n).parts.map((part) => (part.slug === 'shop' ? { ...part, name: 'Our shop' } : part)) }))
    await settle()
    expect(trial.parts().map((part) => part.name)).toEqual(['STOCK', 'Our shop'])
  })

  test('the first part of something new opens on its own', async () => {
    const { trial, look, log } = setup(bundle('x', []))
    await settle()
    expect([log.runs, trial.state()]).toEqual([0, 'none'])
    look({ target: bundle('x', ['stock']) })
    await settle()
    expect(trial.state()).toBe('open')
  })

  test('an environment that ended is replaced when the person comes back', async () => {
    const { trial, log } = setup(bundle('x', ['stock']), (n) => result(n, n * HOUR))
    await settle()
    log.time = HOUR + 1
    trial.renew()
    await settle()
    expect(trial.url()).toBe('stock-admin-2')
  })

  test('a failed restart keeps the environment that still runs', async () => {
    const { trial, log } = setup(bundle('x', ['stock']), (n) => (n === 1 ? result(1) : new Error('no')))
    await settle()
    await trial.start()
    expect([trial.url(), log.failures]).toEqual(['stock-admin-1', 1])
  })

  test('parts without a build are not a failure', async () => {
    const answer = () => new Error('no part has a build yet')
    const [waiting, broken] = [setup(bundle('x', ['stock']), answer, false), setup(bundle('x', ['stock']), answer)]
    await settle()
    expect([waiting.trial.state(), broken.trial.state()]).toEqual(['none', 'failed'])
  })

  test('an answer for something the person left is dropped', async () => {
    const { trial, look } = setup(bundle('x', ['stock']))
    look({ target: bundle('y', []) })
    await settle()
    expect([trial.state(), trial.url()]).toEqual(['none', undefined])
  })
})
