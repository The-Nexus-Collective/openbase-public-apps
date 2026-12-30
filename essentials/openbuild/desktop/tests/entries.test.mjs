import { describe, test } from 'node:test'
import { expect, plugin } from './expect.mjs'

const { partsOf, publishable, statusOf, tryableOf, unpublished, workOf, workOnAll } = plugin('./entries')

const app = (slug, more = {}) => ({ slug, name: slug, description: null, color: 'blue', iconImage: null, published: true, hasPreview: true, canRename: true, managePath: `/apps/${slug}`, ...more })
const site = (slug, more = {}) => ({ slug, siteId: slug, name: slug, canChange: true, published: true, hasPreview: true, previewUrl: null, liveUrl: null, managePath: `/apps/manage/${slug}`, ...more })
const change = (at) => ({ at, by: 'Mia', mine: false, chat: null, what: ['x'] })
const row = (slug, more = {}) => ({ slug, name: slug, kind: 'app', live: true, offline: false, state: 'current', busy: false, building: false, changes: [], usedBy: [], unfinished: null, ...more })
const overview = (more) => ({ viewer: { isAdmin: true }, parts: [], chats: [], ...more })
const listing = (more) => ({ build: { canStart: true, reason: null }, apps: [], sites: [], bundles: [], ...more })
const chat = (key, changed) => ({ key, id: `b-${key}`, parts: Object.entries(changed).map(([slug, was]) => ({ slug, name: slug, kind: 'app', changed: was })) })
const work = (list, of) => workOf(list, partsOf(list), of)

describe('the overview', () => {
  test('what waits to go live comes first, the newest on top, the rest by name', () => {
    const parts = [row('a'), row('b', { changes: [change('2026-12-01')] }), row('c', { changes: [change('2026-12-02')] }), row('d')]
    const list = listing({ apps: ['d', 'a', 'b', 'c'].map((slug) => app(slug)), overview: overview({ parts }) })
    expect(partsOf(list).map((part) => part.slug)).toEqual(['c', 'b', 'a', 'd'])
    expect(unpublished(partsOf(list)).map((part) => part.slug)).toEqual(['c', 'b'])
  })

  test('names stand where the person’s language has them', () => {
    const names = (language, ...all) => partsOf(listing({ apps: all.map((name, i) => app(`a${i}`, { name })) }), language).map((part) => part.name)
    expect(names('de', 'Zeit', 'Ärzte', 'Bad')).toEqual(['Ärzte', 'Bad', 'Zeit'])
    expect(names('no', 'Ål', 'Øl', 'Zoo', 'Ære')).toEqual(['Zoo', 'Ære', 'Øl', 'Ål'])
    expect(names('pl', 'Mapa', 'Łódź', 'Lot')).toEqual(['Lot', 'Łódź', 'Mapa'])
  })

  test('publishing all leaves out what is unfinished or offline', () => {
    const waiting = { changes: [change('2026-12-01')] }
    const parts = [row('a', waiting), row('b', { ...waiting, offline: true }), row('c', { ...waiting, unfinished: { note: 'n' } }), row('d')]
    expect(publishable(partsOf(listing({ overview: overview({ parts }) }))).map((part) => part.slug)).toEqual(['a'])
  })

  test('a website that is offline stays in the list, although nobody builds on it', () => {
    const [shop] = partsOf(listing({ overview: overview({ parts: [row('shop', { kind: 'site', offline: true, usedBy: ['CRM'] })] }) }))
    expect([shop.key, statusOf([shop]), shop.usedBy]).toEqual(['site:shop', 'offline', ['CRM']])
  })

  test('what uses what is told on both sides, also before the user is live', () => {
    const parts = [row('shop', { kind: 'site', live: false, uses: [{ slug: 'stock', name: 'Stock' }] }), row('stock', { uses: [], usedBy: ['CRM'] })]
    const list = partsOf(listing({ sites: [site('shop')], apps: [app('stock')], overview: overview({ parts }) }))
    expect(list.map((part) => [part.slug, part.uses, part.usedBy])).toEqual([['shop', ['Stock'], []], ['stock', [], ['CRM', 'shop']]])
  })

  test('a portal without the overview still lists everything', () => {
    const parts = partsOf(listing({ apps: [app('a', { published: false, hasPreview: false })], sites: [site('s')] }))
    expect(parts.map((part) => [part.key, statusOf([part])])).toEqual([['app:a', 'building'], ['site:s', 'live']])
  })

  test('several that stand differently have unpublished changes together', () => {
    expect(statusOf(partsOf(listing({ apps: [app('a'), app('b', { published: false })] })))).toBe('changed')
  })

  test('one of them publishes as itself, more as a list', () => {
    const parts = partsOf(listing({ apps: [app('a'), app('b')] }))
    expect(workOnAll(parts.slice(0, 1)).whole).toEqual({ part: 'a' })
    expect(workOnAll(parts).whole).toEqual({ parts: ['a', 'b'] })
  })
})

describe('what a chat works on', () => {
  const apps = [app('a'), app('b'), app('crm')]

  test('a chat stands for all it changed, not for what it only used', () => {
    const list = listing({ apps, overview: overview({ chats: [chat('s1', { a: true, b: true, crm: false })] }) })
    const found = work(list, { id: 's1', directory: '/w' })
    expect([found.whole, found.name, found.parts.length]).toEqual([{ parts: ['a', 'b'] }, 'a, b', 2])
  })

  test('a chat that changed one app is about that app', () => {
    const list = listing({ apps, overview: overview({ chats: [chat('s1', { a: true, crm: false })] }) })
    expect(work(list, { id: 's1', directory: '/w' }).whole).toEqual({ part: 'a' })
  })

  test('a chat that changed nothing yet is about nothing', () => {
    const list = listing({ apps, overview: overview({ chats: [chat('s1', { crm: false })] }) })
    expect(work(list, { id: 's1', directory: '/w' })).toBe(undefined)
    expect(work(list, { id: 's2', directory: '/w' })).toBe(undefined)
  })

  test('a chat from before belongs to its folder', () => {
    const bundles = [{ id: 'x', name: 'Shop', directory: '/w/shop', parts: ['b', 'crm'].map((slug) => ({ slug, name: slug, kind: 'app', live: true, change: slug === 'b', allow: false })) }]
    const list = listing({ apps: [app('a', { directory: '/w/a' }), app('b'), app('crm')], bundles, overview: overview({}) })
    expect(work(list, { id: 'old', directory: '/w/a/' }).key).toBe('app:a')
    expect(work(list, { id: 'old', directory: '/w/shop' })).toMatchObject({ name: 'Shop', whole: { bundle: 'x' }, parts: [{ slug: 'b' }] })
  })

  test('a chat in the folder of a website shows it until it changed something, whatever that is', () => {
    const more = { sites: [site('shop', { directory: '/w/shop' })], apps: [app('crm', { directory: '/w/crm' })] }
    const at = (changed) => work(listing({ ...more, overview: overview({ chats: [chat('s1', changed)] }) }), { id: 's1', directory: '/w/shop' }).key
    expect([at({}), at({ crm: false }), at({ crm: true })]).toEqual(['site:shop', 'site:shop', 'app:crm'])
  })

  test('a single website is tried with test data until the person wants real data, and without apps shows its visitor preview', () => {
    const list = listing({ sites: [site('s', { directory: '/w/s', usesApps: true }), site('r', { directory: '/w/r' })], apps: [app('a', { directory: '/w/a' })] })
    expect(tryableOf(work(list, { directory: '/w/s' }))).toMatchObject({ key: 'site:s', whole: { part: 's' } })
    expect(tryableOf(work(list, { directory: '/w/s' }), 'real')).toBe(undefined)
    expect(tryableOf(work(list, { directory: '/w/r' }))).toBe(undefined)
    expect(tryableOf(work(list, { directory: '/w/a' }), 'real').whole).toEqual({ part: 'a' })
  })
})
