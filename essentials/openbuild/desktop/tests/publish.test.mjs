import { describe, test } from 'node:test'
import { expect, plugin } from './expect.mjs'

const { canTakeBack, confirmation, gates, openings, publishAction, publishState } = plugin('./publish')

const part = (slug, more = {}) => ({ slug, name: slug, kind: 'app', state: 'new', deploymentId: `d-${slug}`, ok: true, reasons: [], kinds: [], design: null, site: null, ...more })
const review = (parts, more = {}) => ({ ready: true, busy: false, parts, calls: [], releases: [], viewer: { isAdmin: true, mayPublish: true }, ...more })
const ran = { slug: 'a', name: 'a', from: 'd0', first: false, current: true, needsAdmin: true }
const release = (more = {}) => ({ id: 'r', kind: 'publish', at: '2026-12-28T10:00:00Z', by: '', undoneById: null, parts: [ran], ...more })
const calls = [{ key: 'k', caller: 'Shop', what: 'Reserve', holder: 'Stock' }]

describe('publishing', () => {
  test('the state names what the person can do', () => {
    expect(publishState(review([part('a')]))).toBe('ready')
    expect(publishState(review([part('a')], { busy: true }))).toBe('working')
    expect(publishState(review([part('a')], { ready: false }))).toBe('checking')
    expect(publishState(review([part('a', { state: 'unbuilt', deploymentId: null })]))).toBe('checking')
    expect(publishState(review([part('a', { state: 'current' })]))).toBe('live')
  })

  test('something without a part has nothing to publish and is not live', () => {
    expect(publishState(review([]))).toBe('checking')
  })

  test('the person confirms the builds, designs and calls they read, and nothing that is live already', () => {
    const parts = [part('a', { design: { version: 2, hash: 'h' } }), part('s', { kind: 'site' }), part('old', { state: 'current' })]
    expect(confirmation(review(parts, { calls }))).toEqual({
      parts: [{ slug: 'a', deploymentId: 'd-a', design: { version: 2, hash: 'h' } }, { slug: 's', deploymentId: 'd-s' }],
      calls: ['k'],
    })
  })

  test('the button says when it asks the admins, and when it allows something along with it', () => {
    expect(publishAction(review([]))).toBe('publish')
    expect(publishAction(review([], { calls }))).toBe('publish.allow')
    expect(publishAction(review([], { calls, viewer: { isAdmin: false, mayPublish: false } }))).toBe('publish.request')
  })

  test('a check nobody has words for is left to the details', () => {
    expect(gates(part('a', { kinds: ['tests', 'tomorrow'] }))).toEqual(['tests'])
  })

  test('what becomes public is told for a new version only', () => {
    const opens = [{ label: 'Goods', onlyIf: ['In the shop'], fields: [{ label: 'Name', file: false }, { label: 'Picture', file: true }] }, { label: 'Hours', onlyIf: [], fields: [] }]
    expect(openings(part('a', { opens }))).toEqual([{ line: 'Goods: Name, Picture', onlyIf: ['In the shop'], files: ['Picture'] }, { line: 'Hours', onlyIf: [], files: [] }])
    expect(openings(part('a', { opens, state: 'current' }))).toEqual([])
    expect(openings(part('a'))).toEqual([])
  })
})

describe('taking back', () => {
  test('a release goes back once, and only while it still runs', () => {
    expect(canTakeBack(release(), true)).toBe(true)
    expect(canTakeBack(release({ undoneById: 'r2' }), true)).toBe(false)
    expect(canTakeBack(release({ kind: 'rollback' }), true)).toBe(false)
    expect(canTakeBack(release({ parts: [{ ...ran, current: false }] }), true)).toBe(false)
    expect(canTakeBack(release({ mayTakeBack: false }), true)).toBe(false)
  })

  test('a member takes back only what they may switch', () => {
    expect(canTakeBack(release(), false)).toBe(false)
    expect(canTakeBack(release({ parts: [{ ...ran, needsAdmin: false }] }), false)).toBe(true)
  })
})
