import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { withContainers } from '../server/confluence'
import type { Ctx } from '../server/engine'
import { continueImport } from '../server/importing'
import { failureOf, fillStep, type ImportRecord, type Plan } from '../server/notion'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'

const saved = vi.hoisted(() => [] as string[])
const saveHook = vi.hoisted(() => ({ fn: null as null | ((page: { id: string }, body: string) => Promise<void>) }))
vi.mock('../server/engine', async (original) => ({ ...(await original<typeof import('../server/engine')>()), editPage: async (_ctx: unknown, page: { id: string }, input: { body: string }) => {
  if (input.body.length > 1_000_000) throw new OpenBaseError(409, 'conflict', 'The page is too long', ['page_too_long'])
  if (saveHook.fn) await saveHook.fn(page, input.body)
  return saved.push(input.body), page
} }))

const source = { kind: 'confluence', account: 'a', site: 'https://acme-test.atlassian.net', space: 'T', spaceId: '1', name: 'Team', homepage: '10' } as const
const filling = { id: 'imp', version: 1, parent: 'space', archive: null, source, phase: 'filling', running: null } as ImportRecord
const plan: Plan = { items: [{ key: '10', kind: 'page', title: 'Home', parent: null, md: 'confluence:10', dir: '' }], links: {} }
const image = (name: string) => `<img src="/wiki/download/attachments/10/${name}" alt="${name[0]}">`
type Took = { ms: number; fails?: boolean; limited?: boolean }

function confluence(html: string, took: Record<string, Took>, missing = 0) {
  const seen = { timeouts: [] as number[], assets: [] as string[] }
  const rows = (name: string) => (name === 'importItems' ? [{ id: 'c10', key: '10', page: 'p10', filled: false }] : name === 'pages' ? [{ id: 'p10', slug: 'home', title: 'Home', status: 'active', version: 1 }] : [])
  const answer = (url: string) => (url.includes('body-format=') ? { title: 'Home', body: { export_view: { value: `<p>${html}</p>` } } } : { results: url.includes('/spaces?') ? [{ id: '1', name: 'Team' }] : [] })
  const ctx = {
    env: 'live',
    db: { collection: (name: string) => ({ list: async () => rows(name), insert: async (data: { file: { id: string } }) => (seen.assets.push(data.file.id), data), update: async (id: string) => ({ id }) }) },
    connectors: { request: async ({ url }: { url: string }) => (/\/download(\/|$)/.test(url) ? { status: 302, headers: { location: `https://media.test/${url.split('/').at(-1)}` }, body: '' } : { status: missing-- > 0 ? 404 : 200, headers: {}, body: JSON.stringify(answer(url)) }) },
    http: {
      download: async ({ name, timeoutMs }: { name: string; timeoutMs: number }) => {
        seen.timeouts.push(timeoutMs)
        vi.setSystemTime(Date.now() + took[name]!.ms)
        if (took[name]!.limited) throw Object.assign(new Error('An app makes at most 120 requests a minute to one origin'), { code: 'rate_limited' })
        if (took[name]!.fails) throw new Error('timed out')
        return { status: 200, headers: {}, file: { id: `f-${name}`, name } }
      },
    },
  } as unknown as Ctx
  return { ctx, seen }
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
  saved.length = 0
  saveHook.fn = null
})
afterEach(() => vi.useRealTimers())

describe('an import step and its deadline', () => {
  it('[S917] stops at a file started too late for its share of the step, keeps the files before it and saves nothing', async () => {
    const { ctx, seen } = confluence(image('a.png') + image('b.png'), { 'a.png': { ms: 30_000 }, 'b.png': { ms: 20_000, fails: true } })
    const step = await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect(step).toEqual({ filled: 0, done: false, left: [], limited: false, at: { phase: 'filling', index: 0, count: 0 } })
    expect([seen.timeouts, seen.assets, saved]).toEqual([[45_000, 15_000], ['f-a.png'], []])
  })

  it('[S917] leaves out a file that ran out of a fair share of the step, and saves the page without it', async () => {
    const { ctx, seen } = confluence(`See ${image('a.png')}`, { 'a.png': { ms: 46_000, fails: true } })
    const step = await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect(step).toEqual({ filled: 1, done: true, left: ['a.png (timed out)'], limited: false, at: { phase: 'filling', index: 1, count: 1 } })
    expect([seen.timeouts, seen.assets, saved]).toEqual([[45_000], [], ['See a']])
  })

  it('[S917] stops at the outbound rate limit without failing or leaving the file out', async () => {
    const { ctx, seen } = confluence(image('a.png') + image('b.png'), { 'a.png': { ms: 1_000 }, 'b.png': { ms: 0, limited: true } })
    const step = await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect(step).toEqual({ filled: 0, done: false, left: [], limited: true, at: { phase: 'filling', index: 0, count: 0 } })
    expect([seen.assets, saved]).toEqual([['f-a.png'], []])
  })

  it('[S917] brings in the file a card shows, under its whole name, instead of a link to its own page', async () => {
    const card = '<a href="/wiki/spaces/T/pages/10/Home?preview=%2F10%2F501%2FThe+team+plan.pdf"><span>The team p…</span></a>'
    const { ctx, seen } = confluence(card, { 'The team plan.pdf': { ms: 1_000 } })
    const step = await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect([step.filled, step.left, seen.assets]).toEqual([1, [], ['f-The team plan.pdf']])
    expect(saved).toEqual(['[The team plan.pdf](file:f-The team plan.pdf)'])
  })

  it('[S917] brings in a file whose name has square brackets, and still the picture inside a link', async () => {
    const card = '<p><a href="/wiki/spaces/T/pages/10/Home?preview=%2F10%2F502%2F%5BNew%5D+plan.pdf"><span>[New] pl…</span></a></p>'
    const linked = '<p><a href="https://example.com"><img alt="a" src="/wiki/download/attachments/10/a.png"/></a></p>'
    const { ctx, seen } = confluence(card + linked, { '[New] plan.pdf': { ms: 1_000 }, 'a.png': { ms: 1_000 } })
    const step = await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect([step.filled, step.left, seen.assets]).toEqual([1, [], ['f-[New] plan.pdf', 'f-a.png']])
    expect(saved[0]).toContain('[[New] plan.pdf](file:f-[New] plan.pdf)')
  })

  it('[S917] keeps a table cell whole when it links to another page', async () => {
    const link = '<a href="/wiki/spaces/T/pages/10/Home">the levels</a>'
    const { ctx } = confluence(`Read ${link}</p><table><tr><th>Date</th><th>Outcome</th></tr><tr><td>May</td><td>See ${link} and the rest</td></tr></table><p>`, {})
    await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect(saved[0]).toContain('Read [[home|the levels]]')
    const { blocks, provenance } = fromMarkdown(saved[0]!)
    expect(toMarkdown(blocks, provenance)).toContain('| May | See [[home\\|the levels]] and the rest |')
  })

  it('[S917] names a linked page by its own title when the label is an address, and drops the label\'s formatting', async () => {
    const link = (label: string) => `<a href="/wiki/spaces/T/pages/10/Home">${label}</a>`
    const { ctx } = confluence(`At ${link('https://acme-test.atlassian.net/wiki/spaces/T/pages/10/Home')} and ${link('<em>the <strong>levels</strong></em>')}`, {})
    await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect(saved[0]).toBe('At [[home]] and [[home|the levels]]')
    const { blocks, provenance } = fromMarkdown(saved[0]!)
    expect(toMarkdown(blocks, provenance).trim()).toBe(saved[0])
  })

  it('[S917] keeps two prices in one line as text, not as a formula', async () => {
    const { ctx } = confluence('Costs 599$/month and 0.001$ per call, <code>$HOME</code>', {})
    await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect(JSON.stringify(fromMarkdown(saved[0]!).blocks)).toContain('Costs 599$/month and 0.001$ per call, ')
    expect(saved[0]).toContain('`$HOME`')
  })

  it('[S917] brings in a file attached to another page through that page, and goes on when the page is gone', async () => {
    const link = (page: string, name: string) => `<p><a href="/wiki/download/attachments/${page}/${name}?version=1">${name}</a></p>`
    const { ctx, seen } = confluence('', { 'flyer.pdf': { ms: 1_000 } })
    const asked: string[] = []
    ctx.connectors.request = (async ({ url }: { url: string }) => {
      const path = url.slice(source.site.length)
      asked.push(path)
      if (path.includes('body-format=')) return { status: 200, headers: {}, body: JSON.stringify({ title: 'Home', body: { export_view: { value: link('77', 'flyer.pdf') + link('88', 'lost.pdf') } } }) }
      if (path.startsWith('/wiki/api/v2/pages/77/attachments')) return { status: 200, headers: {}, body: JSON.stringify({ results: [{ id: 'att7', title: 'flyer.pdf' }] }) }
      if (path.startsWith('/wiki/api/v2/pages/10/attachments')) return { status: 200, headers: {}, body: JSON.stringify({ results: [] }) }
      if (path === '/wiki/rest/api/content/77/child/attachment/att7/download') return { status: 302, headers: { location: 'https://media.test/flyer.pdf' }, body: '' }
      return { status: path.startsWith('/wiki/download/') ? 401 : 404, headers: {}, body: '' }
    }) as unknown as typeof ctx.connectors.request
    const step = await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })
    expect([step.filled, step.left, seen.assets]).toEqual([1, ['lost.pdf (Confluence answered 401)'], ['f-flyer.pdf']])
    expect(saved).toEqual(['[flyer.pdf](file:f-flyer.pdf)\n\nlost.pdf'])
    expect(asked).not.toContain('/wiki/download/attachments/77/flyer.pdf?version=1')
  })
})

function importing(lease: 'refused' | 'free', record = filling) {
  const seen = { updates: [] as Record<string, unknown>[], timers: [] as unknown[] }
  const imports = {
    get: async () => record,
    update: async (_id: string, patch: Record<string, unknown>) => {
      if (typeof patch.running === 'string' && lease === 'refused') throw new Error('Too many writes are waiting')
      seen.updates.push(patch)
      return { ...record, ...patch }
    },
  }
  const ctx = { db: { collection: () => imports }, timers: { set: async (timer: { data: unknown }) => void seen.timers.push(timer.data) } } as unknown as Ctx
  return { ctx, seen }
}

describe('the folders a Confluence page sits in', () => {
  const page = { id: '3', title: 'Page', parentId: '2', parentType: 'folder', position: 0 }
  const site = (folders: Record<string, unknown>) => ({ connectors: { request: async ({ url }: { url: string }) => {
    const found = url.includes('/spaces?') ? { results: [{ id: '1', name: 'Team' }] } : folders[url.split('/').at(-1)!]
    return { status: found ? 200 : 404, headers: {}, body: JSON.stringify(found ?? {}) }
  } } }) as unknown as Ctx

  it('[S917] are looked up, with the folders they sit in themselves', async () => {
    const ctx = site({ 2: { id: '2', title: 'Inner', parentId: '1', parentType: 'folder', position: 5 }, 1: { id: '1', title: 'Outer', parentId: '10', parentType: 'page', position: 7 } })
    const listed = await withContainers(ctx, source, [page], Date.now() + 1_000)
    expect(listed.map((p) => [p.id, p.title, p.parentId, p.container])).toEqual([['3', 'Page', '2', undefined], ['2', 'Inner', '1', true], ['1', 'Outer', '10', true]])
  })

  it('[S917] keep their pages together when Confluence does not know them', async () => {
    expect((await withContainers(site({}), source, [page], Date.now() + 1_000))[1]).toEqual({ id: '2', title: 'folder', parentId: null, position: 0, container: true })
  })
})

describe('a Confluence page that is not found', () => {
  it('[S917] is asked for again', async () => {
    const { ctx } = confluence('See it', {}, 1)
    expect(await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })).toMatchObject({ filled: 1, done: true, left: [] })
    expect(saved).toEqual(['See it'])
  })

  it('[S917] is left out by its title, and the import goes on', async () => {
    const { ctx } = confluence('See it', {}, 2)
    expect(await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })).toMatchObject({ filled: 1, done: true, left: ['Home (Confluence does not know this page)'] })
    expect(saved).toEqual([])
  })
})

describe('a Confluence page longer than a record can hold', () => {
  it('[S917] comes in whole', async () => {
    const domains = Array.from({ length: 6_000 }, (_, i) => `domain-${i}.example`)
    const { ctx } = confluence(domains.join('<br>'), {})
    expect(await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })).toMatchObject({ filled: 1, done: true, left: [] })
    expect(saved[0]!.length).toBeGreaterThan(100_000)
    expect(domains.filter((d) => !saved[0]!.includes(d))).toEqual([])
  })
})

describe('a Confluence page too long for any page', () => {
  it('[S917] is left out by its title, and the import goes on', async () => {
    const { ctx } = confluence('long '.repeat(250_000), {})
    expect(await fillStep(ctx, filling, plan, { bytes: 0, input: 0 })).toMatchObject({ filled: 1, done: true, left: ['Home (too long for one page)'] })
  })
})

describe('a Confluence connection that stopped working', () => {
  it('[S917] stops the import instead of leaving out every page as not found', async () => {
    const { ctx } = confluence('See it', {}, 99)
    const stopped = await fillStep(ctx, filling, plan, { bytes: 0, input: 0 }).catch(failureOf)
    expect(stopped).toEqual({ error: 'Confluence refused the connection; check its email and API token', resumable: true })
    expect(saved).toEqual([])
  })
})

describe('an import at the outbound rate limit', () => {
  it('[S917] waits before its next step and stays in filling', async () => {
    const { ctx } = confluence(image('a.png'), { 'a.png': { ms: 0, limited: true } })
    const { ctx: held, seen } = importing('free', { ...filling, plan: { id: 'plan' } } as ImportRecord)
    const waits: number[] = []
    const both = {
      ...ctx,
      db: { collection: (name: string) => (name === 'imports' ? held : ctx).db.collection(name as 'imports') },
      files: { readText: async () => ({ text: JSON.stringify(plan) }) },
      timers: { set: async (timer: { at: Date }) => void waits.push(timer.at.getTime() - Date.now()) },
    } as unknown as Ctx
    await continueImport(both, { id: 'imp' })
    expect(waits.at(-1)).toBe(15_000)
    expect(seen.updates.at(-1)).toMatchObject({ phase: 'filling', filled: 0, running: null })
  })
})

describe('an import step that fails', () => {
  it('[S915] says why it stopped and can be resumed', () => {
    expect(failureOf(new Error('Confluence answered 500'))).toEqual({ error: 'The import stopped; try again (Confluence answered 500)', resumable: true })
  })
})

describe('an import that runs out of retries', () => {
  it('[S915] stops as failed, so it can be resumed, when the last try cannot run', async () => {
    const { ctx, seen } = importing('refused')
    await continueImport(ctx, { id: 'imp', attempt: 3 })
    expect(seen.updates).toEqual([{ phase: 'failed', error: 'The import stopped; try again', failedIn: 'filling', running: null }])
    expect(seen.timers).toEqual([{ importing: { id: 'imp', attempt: 4 } }])
  })

  it('[S915] stops as failed, so it can be resumed, when the last try was cut off', async () => {
    const { ctx, seen } = importing('free')
    await continueImport(ctx, { id: 'imp', attempt: 4 })
    expect([seen.updates, seen.timers]).toEqual([[{ phase: 'failed', error: 'The import stopped; try again', failedIn: 'filling', running: null }], []])
  })
})

function severalPages(count: number, onFetch?: (id: string) => Promise<void> | void) {
  const ids = Array.from({ length: count }, (_, i) => String(10 + i))
  const items = ids.map((id) => ({ id: `c${id}`, key: id, page: `p${id}`, filled: false }))
  const pageRows = ids.map((id) => ({ id: `p${id}`, slug: `page-${id}`, title: `Page ${id}`, status: 'active', version: 1 }))
  const multiPlan: Plan = { items: ids.map((id) => ({ key: id, kind: 'page', title: `Page ${id}`, parent: null, md: `confluence:${id}`, dir: '' })), links: {} }
  const fetched: string[] = []
  let inFlight = 0
  let maxInFlight = 0
  const ctx = {
    env: 'live',
    db: {
      collection: (name: string) => ({
        list: async () => (name === 'importItems' ? items.map((x) => ({ ...x })) : name === 'pages' ? pageRows : []),
        update: async (id: string, patch: { filled?: boolean }) => {
          const hit = items.find((x) => x.id === id)
          if (hit && patch.filled !== undefined) hit.filled = patch.filled
          return { id }
        },
      }),
    },
    connectors: {
      request: async ({ url }: { url: string }) => {
        const id = /\/pages\/(\d+)\?/.exec(url)![1]!
        fetched.push(id)
        inFlight++
        if (inFlight > maxInFlight) maxInFlight = inFlight
        try {
          if (onFetch) await onFetch(id)
          return { status: 200, headers: {}, body: JSON.stringify({ title: `Page ${id}`, body: { export_view: { value: `<p>Text ${id}</p>` } } }) }
        } finally {
          inFlight--
        }
      },
    },
  } as unknown as Ctx
  return { ctx, plan: multiPlan, items, fetched, maxInFlight: () => maxInFlight }
}

describe('saving pages as they arrive', () => {
  it('[S917] saves each page as soon as its text is ready and keeps every page it fetched when the step runs out of time', async () => {
    const events: string[] = []
    const { ctx, plan: multi, fetched } = severalPages(3, (id) => {
      events.push(`fetch:${id}`)
      vi.setSystemTime(Date.now() + (id === '12' ? 6_000 : 20_000))
    })
    saveHook.fn = async (page) => {
      events.push(`save:${page.id}`)
      vi.setSystemTime(Date.now() + 8_000)
    }
    const step = await fillStep(ctx, filling, multi, { bytes: 0, input: 0 })
    expect(step).toEqual({ filled: 2, done: false, left: [], limited: false, at: { phase: 'filling', index: 2, count: 2 } })
    expect(fetched).toEqual(['10', '11'])
    expect(saved).toEqual(['Text 10', 'Text 11'])
    expect(events.indexOf('save:p10')).toBeLessThan(events.indexOf('fetch:11'))
  })

  it('[S917] fetches one Confluence page at a time', async () => {
    const { ctx, plan: multi, maxInFlight } = severalPages(4, async () => {
      await Promise.resolve()
    })
    const step = await fillStep(ctx, filling, multi, { bytes: 0, input: 0 })
    expect([step.filled, step.done, maxInFlight()]).toEqual([4, true, 1])
  })

  it('[S917] does not move past a failed save and resumes without repeating pages already saved', async () => {
    const { ctx, plan: multi, items, fetched } = severalPages(3)
    let release!: () => void
    const hold = new Promise<void>((ok) => { release = ok })
    saveHook.fn = async (page) => {
      if (page.id === 'p11') {
        await hold
        throw new OpenBaseError(409, 'conflict', 'version mismatch')
      }
      if (page.id === 'p12') release()
    }
    await expect(fillStep(ctx, filling, multi, { bytes: 0, input: 0 })).rejects.toThrow('version mismatch')
    expect(items.map((x) => x.filled)).toEqual([true, false, true])
    fetched.length = 0
    saveHook.fn = null
    const resumed = await fillStep(ctx, filling, multi, { bytes: 0, input: 0 })
    expect(resumed).toEqual({ filled: 3, done: true, left: [], limited: false, at: { phase: 'filling', index: 3, count: 3 } })
    expect(fetched).toEqual(['11'])
  })

  it('[S917] ends only after its open saves when loading the next pages fails', async () => {
    const { ctx, plan: multi, items } = severalPages(51)
    const collection = ctx.db.collection.bind(ctx.db)
    let lists = 0
    ctx.db.collection = ((name: 'pages') => {
      const rows = collection(name)
      return name === 'pages' ? { ...rows, list: async () => (++lists > 1 ? Promise.reject(new Error('the database is away')) : rows.list()) } : rows
    }) as typeof ctx.db.collection
    saveHook.fn = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve()
    }
    await expect(fillStep(ctx, filling, multi, { bytes: 0, input: 0 })).rejects.toThrow('the database is away')
    expect(items.filter((x) => x.filled)).toHaveLength(50)
  })

  it('[S917] stops at the rate limit after saving pages already fetched', async () => {
    const { ctx, plan: multi, items } = severalPages(3, (id) => {
      if (id === '12') throw Object.assign(new Error('rate limited'), { code: 'rate_limited' })
    })
    const step = await fillStep(ctx, filling, multi, { bytes: 0, input: 0 })
    expect(step).toEqual({ filled: 2, done: false, left: [], limited: true, at: { phase: 'filling', index: 2, count: 2 } })
    expect([saved, items.map((x) => x.filled)]).toEqual([['Text 10', 'Text 11'], [true, true, false]])
  })
})
