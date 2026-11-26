import { beforeAll, describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import type { FileRef } from '@openbase/app-sdk'
import { as, client, people, prepared } from './helpers'
import { lyingZip } from './zips'

type Entered = { own: string; company: string }
type Made = { id: string; title: string }
type Read = { markdown: string; kind: string; parent: string | null }
type Property = { id: string; name: string; type: string; options?: { id: string; label: string }[] }
type Queried = { rows: { id: string; title: string; values: Record<string, unknown> }[] }
type Synced = { synced: ({ page: string; block: string; title: string; blocks: { id: string; type: string }[] } | { page: string; block: string; missing: true })[] }
type Exported = { pages: { id: string; title: string; path: string; markdown: string }[]; tables: { path: string; csv: string }[]; files: { path: string; file: string; name: string }[] }
type ImportState = { id: string; phase: string; total: number; made: number; filled: number; error: string | null; resumable: boolean }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

async function blocksOf(by: ReturnType<typeof as>, page: string): Promise<{ id: string; type: string; content?: { text?: string }[] }[]> {
  const record = await by.collection('pages').get(page)
  const content = record?.content as FileRef | null | undefined
  if (!content) return []
  return JSON.parse(await (await by.files.download(content.id)).text()).blocks
}

async function runImport(by: ReturnType<typeof as>, parent: string, files: Record<string, Uint8Array> | Uint8Array): Promise<ImportState> {
  const zip = files instanceof Uint8Array ? files : zipSync(files)
  const archive = await by.files.upload(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), { collection: 'imports', field: 'archive', name: 'export.zip' })
  let state = await by.action<ImportState>('startImport', { parent, archive: archive.id })
  for (let i = 0; i < 50 && (state.phase === 'planning' || state.phase === 'creating' || state.phase === 'filling'); i++) state = await by.action<ImportState>('runImport', { import: state.id })
  return state
}

let ids: Entered = { own: '', company: '' }
let colleagueOwn = ''

beforeAll(async () => {
  const [mine, theirs] = await Promise.all([employee.action<Entered>('enter', {}), colleague.action<Entered>('enter', {})])
  ids = mine
  colleagueOwn = theirs.own
})

const page = async (parent: string, title: string) => (await employee.action<Made>('createPage', { parent, title })).id
const edited = (id: string, body: string) => employee.action<{ id: string; slug: string; content: FileRef | null }>('editPage', { id, body })

describe('templates', () => {
  it('[S131] makes a page from a template with today and the person put in, in a place the person may change', async () => {
    const template = await page(ids.company, 'Standup @today')
    await edited(template, 'Notes taken @today by @me.\n\nWrite to team@meetings.example, keep `@today` and @todays.\n\n```\n@today stays\n```\n\n- Yesterday\n- Today')
    await employee.action('setTemplate', { page: template, on: true })

    const [listed, made] = await Promise.all([
      colleague.action<{ templates: { id: string }[] }>('templates', {}),
      colleague.action<Made>('fromTemplate', { template, parent: colleagueOwn, today: '2026-11-24' }),
    ])
    expect(listed.templates.map((t) => t.id)).toContain(template)
    expect(made.title).toBe('Standup 2026-11-24')
    const [read, copy] = await Promise.all([colleague.action<Read>('readPage', { page: made.id }), colleague.collection('pages').get(made.id)])
    expect(read.markdown).toContain('Notes taken 2026-11-24 by')
    expect(read.markdown).toContain(`(person:${people.colleague.id})`)
    expect(read.markdown).toContain('team@meetings.example')
    expect(read.markdown).toContain('`@today`')
    expect(read.markdown).toContain('@todays')
    expect(read.markdown).toContain('@today stays')
    expect(read.markdown).not.toContain('Notes taken @today')
    expect(copy?.template ?? null).toBeNull()
    expect(copy?.parent).toBe(colleagueOwn)
  })

  it('[S132] refuses a template the person may not read, and a place the person may not change', async () => {
    const templateIn = async (parent: string, title: string) => {
      const id = await page(parent, title)
      await employee.action('setTemplate', { page: id, on: true })
      return id
    }
    const [template, hidden, plain] = await Promise.all([templateIn(ids.company, 'Standup'), templateIn(ids.own, 'Private Template'), page(ids.company, 'Not a template')])
    await Promise.all([
      expect(colleague.action('fromTemplate', { template: hidden, parent: colleagueOwn })).rejects.toMatchObject({ status: 404 }),
      expect(colleague.action('fromTemplate', { template, parent: ids.own })).rejects.toMatchObject({ status: 404 }),
      expect(colleague.action('setTemplate', { page: hidden, on: false })).rejects.toMatchObject({ status: 404 }),
      expect(colleague.action('fromTemplate', { template: plain, parent: colleagueOwn })).rejects.toMatchObject({ status: 404 }),
    ])
  })

  async function bugs(body?: string) {
    const db = (await employee.action<{ id: string }>('createDatabase', { parent: ids.company, title: 'Bugs' })).id
    const status = await employee.action<Property>('addProperty', { database: db, name: 'Status', type: 'select', options: [{ label: 'New' }, { label: 'Fixed' }] })
    const fresh = status.options!.find((o) => o.label === 'New')!.id
    const tplRow = (await employee.action<{ id: string }>('addRow', { database: db, title: 'Bug report', values: { [status.id]: fresh } })).id
    if (body) await edited(tplRow, body)
    await employee.action('setTemplate', { page: tplRow, on: true })
    return { db, status: status.id, fresh, tplRow }
  }

  const reported = prepared(() => bugs('## Steps to reproduce\n\nFound @today.'))

  it('[S133] starts new rows from a template row and leaves template rows out of views', async () => {
    const { db, status, fresh, tplRow } = reported
    expect((await employee.action<Queried>('queryView', { database: db })).rows).toEqual([])
    const fromTpl = await employee.action<{ id: string }>('addRow', { database: db, template: tplRow, today: '2026-11-24' })
    const [queried, read] = await Promise.all([employee.action<Queried>('queryView', { database: db }), employee.action<Read>('readPage', { page: fromTpl.id })])
    expect(queried.rows.map((r) => r.id)).toEqual([fromTpl.id])
    expect(queried.rows[0]).toMatchObject({ title: 'Bug report', values: { [status]: fresh } })
    expect(read.markdown).toContain('Found 2026-11-24.')
  })

  const defaulted = prepared(() => bugs())

  it('[S133] starts new rows from the default template row unless asked for a blank one', async () => {
    const { db, status, fresh, tplRow } = defaulted
    await employee.action('setDefaultTemplate', { database: db, template: tplRow })
    const [templates, byDefault, blank] = await Promise.all([
      employee.action('rowTemplates', { database: db }),
      employee.action<{ id: string }>('addRow', { database: db, title: 'Crash on save' }),
      employee.action<{ id: string }>('addRow', { database: db, title: 'Typo', blank: true }),
    ])
    expect(templates).toMatchObject({ defaultTemplate: tplRow, templates: [{ id: tplRow }] })
    const [after] = await Promise.all([
      employee.action<Queried>('queryView', { database: db }).then((q) => q.rows),
      expect(colleague.action('setDefaultTemplate', { database: db, template: blank.id })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(after.find((r) => r.id === byDefault.id)).toMatchObject({ title: 'Crash on save', values: { [status]: fresh } })
    expect(after.find((r) => r.id === blank.id)?.values[status] ?? null).toBeNull()
  })
})

describe('synced blocks and export', () => {
  const synced = async () => {
    const [{ source, block }, host] = await Promise.all([
      (async () => {
        const source = await page(ids.own, 'On-call rota')
        const { content } = await edited(source, 'Week 48 is Kim.\n\nWeek 49 is Ola.')
        const [first] = JSON.parse(await (await employee.files.download(content!.id)).text()).blocks as { id: string }[]
        return { source, block: first!.id }
      })(),
      page(ids.company, 'Team page'),
    ])
    const { content } = await edited(host, `Intro\n\n[On-call rota](/pages/${source}#${block} "synced")`)
    return { source, block, host, content: content! }
  }

  const shown = prepared(synced)

  it('[S134] shows a block of another page where it is synced, and nothing of it to someone who may not read the source', async () => {
    const { source, block, host, content } = shown
    const [blocks, seen, hidden, asked] = await Promise.all([
      employee.files.download(content.id).then(async (file) => JSON.parse(await file.text()).blocks as { type: string; props?: Record<string, string> }[]),
      employee.action<Synced>('syncedBlocks', { page: host }),
      colleague.action<Synced>('syncedBlocks', { page: host }),
      colleague.action<Synced>('syncedBlocks', { page: host, extra: [{ page: source, block: 'nope' }, { page: '../x', block }] }),
      expect(member.action('syncedBlocks', { page: ids.own })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(blocks.find((b) => b.type === 'synced')!.props).toMatchObject({ page: source, block })
    expect(seen.synced).toMatchObject([{ page: source, block, title: 'On-call rota', blocks: [{ id: block, type: 'paragraph' }] }])
    expect(hidden.synced).toEqual([{ page: source, block, missing: true }])
    expect(asked.synced.every((s) => 'missing' in s)).toBe(true)
  })

  const handbook = prepared(async () => {
    const root = await page(ids.company, 'Handbook')
    const childOf = async () => {
      const child = await page(root, 'Holidays')
      const requests = (await employee.action<{ id: string }>('createDatabase', { parent: root, title: 'Requests' })).id
      await page(root, '...')
      await page(root, 'logo.png')
      return { child, requests }
    }
    const [{ child, requests }, synced_, file] = await Promise.all([
      childOf(),
      synced(),
      employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'logo.png' }),
    ])
    const filled = async () => {
      await employee.action('addProperty', { database: requests, name: 'Status', type: 'text' })
      await Promise.all([
        (async () => {
          const desks = await employee.action<{ id: string }>('addRow', { database: requests, title: 'More desks' })
          await Promise.all([edited(desks.id, 'Two by the window.'), employee.action('addRow', { database: requests, title: '=HYPERLINK("http://evil")' })])
        })(),
        (async () => {
          const draft = await employee.action<{ id: string }>('addRow', { database: requests, title: 'Draft request' })
          await employee.action('setTemplate', { page: draft.id, on: true })
        })(),
      ])
    }
    const written = async () => {
      const [{ slug: childSlug }] = await Promise.all([edited(child, 'Ask your lead.'), employee.action('attachAsset', { page: root, file })])
      await edited(root, `Welcome. See [[${childSlug}]].\n\n![Logo](file:${file.id})`)
    }
    await Promise.all([filled(), written(), employee.action('movePage', { id: synced_.host, parent: root })])
    return { root, synced_ }
  })

  it('[S135] exports a page with the pages inside it, its pictures and its databases', async () => {
    const { root, synced_ } = handbook
    const [out, hidden] = await Promise.all([
      employee.action<Exported>('exportPages', { page: root, children: true }),
      colleague.action<Exported>('exportPages', { page: synced_.host }),
      expect(colleague.action('exportPages', { page: synced_.source })).rejects.toMatchObject({ status: 404 }),
    ])
    const paths = out.pages.map((p) => p.path)
    expect(paths).toEqual(['Handbook.md', 'Handbook/Holidays.md', 'Handbook/Requests.md', 'Handbook/Untitled.md', 'Handbook/logo.png.md', 'Handbook/Team page.md', 'Handbook/Requests/More desks.md', 'Handbook/Requests/=HYPERLINK( http evil ).md'])
    const top = out.pages[0]!.markdown
    expect(top).toMatch(/\]\(Handbook\/Holidays\.md\)/)
    expect(out.files).toHaveLength(1)
    expect(out.files[0]!.path).not.toBe('Handbook/logo.png.md')
    expect(top).toContain(`](${out.files[0]!.path.split('/').map(encodeURIComponent).join('/')})`)
    expect(out.pages.find((p) => p.title === 'More desks')!.markdown).toContain('Two by the window.')
    const team = out.pages.find((p) => p.title === 'Team page')!.markdown
    expect(team).toContain('Week 48 is Kim.')
    expect(team).not.toContain('"synced"')
    expect(out.tables).toHaveLength(1)
    expect(out.tables[0]!.path).toBe('Handbook/Requests.csv')
    expect(out.tables[0]!.csv.split('\r\n')).toEqual(['Title,Status', 'More desks,', `"'=HYPERLINK(""http://evil"")",`])
    const all = [...paths, ...out.files.map((f) => f.path), ...out.tables.map((t) => t.path)].map((p) => p.toLowerCase())
    expect(new Set(all).size).toBe(all.length)
    expect(all.every((p) => p.split('/').every((part) => part !== '' && !/^\.+$/.test(part) && !part.startsWith('.')))).toBe(true)
    expect(hidden.pages[0]!.markdown).not.toContain('Week 48')
  })
})

describe('bringing in a Notion export', () => {
  const a = '0123456789abcdef0123456789abcdef'
  const b = 'fedcba9876543210fedcba9876543210'
  const d = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const r = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  let state: ImportState
  let place = ''

  beforeAll(async () => {
    place = (await colleague.action<Made>('createPage', { parent: colleagueOwn, title: 'Notion import' })).id
    state = await runImport(colleague, place, {
      [`Wiki ${a}.md`]: strToU8(`# Wiki\n\nStart here. Read [Onboarding](Wiki%20${a}/Onboarding%20${b}.md).\n\n![diagram](Wiki%20${a}/diagram.png)\n`),
      [`Wiki ${a}/Onboarding ${b}.md`]: strToU8('# Onboarding\n\nDay one: laptop.\n'),
      [`Wiki ${a}/diagram.png`]: PIXEL,
      [`Wiki ${a}/Tasks ${d}.csv`]: strToU8('Name,Status,Points,Due,Done,Tags\nShip it,Doing,3,"November 24, 2026",Yes,"web, api"\nWrite docs,Todo,1,2026-11-30,No,web\nReview,Doing,2,,No,api\n'),
      [`Wiki ${a}/Tasks ${d}/Ship it ${r}.md`]: strToU8('# Ship it\n\nStatus: Doing\nPoints: 3\n\nShip on Tuesday.\n'),
    })
  })

  const inside = async () => {
    const [wiki] = await colleague.collection('pages').list({ where: { parent: place, title: 'Wiki' }, limit: 1 })
    expect(wiki).toBeTruthy()
    return { wiki: wiki!, pages: await colleague.collection('pages').list({ where: { parent: wiki!.id }, limit: 10 }) }
  }

  it('[S136] brings in a Notion export: pages inside pages, links and pictures', async () => {
    expect(state).toMatchObject({ phase: 'done', total: 6, error: null })
    const { wiki, pages } = await inside()
    expect(pages.map((p) => p.title).sort()).toEqual(['Onboarding', 'Tasks'])
    const onboarding = pages.find((p) => p.title === 'Onboarding')!
    const wikiText = (await colleague.action<Read>('readPage', { page: wiki.id })).markdown
    expect(wikiText).toContain(`[[${onboarding.slug}`)
    expect(wikiText).toMatch(/!\[diagram\]\(file:[^)]+\)/)
  })

  it('[S136] brings in a Notion export: a database with typed properties', async () => {
    const tasks = (await inside()).pages.find((p) => p.title === 'Tasks')!
    expect(tasks.kind).toBe('database')
    const queried = await colleague.action<Queried & { properties: Property[] }>('queryView', { database: tasks.id })
    expect(queried.properties.map((p) => [p.name, p.type])).toEqual([
      ['Status', 'select'],
      ['Points', 'number'],
      ['Due', 'date'],
      ['Done', 'checkbox'],
      ['Tags', 'multi'],
    ])
    const ship = queried.rows.find((row) => row.title === 'Ship it')!
    const prop = (name: string) => queried.properties.find((p) => p.name === name)!.id
    expect(ship.values[prop('Points')]).toBe(3)
    expect(ship.values[prop('Due')]).toEqual({ start: '2026-11-24', end: null })
    expect(ship.values[prop('Done')]).toBe(true)
    expect((ship.values[prop('Tags')] as string[]).length).toBe(2)
    const shipText = (await colleague.action<Read>('readPage', { page: ship.id })).markdown
    expect(shipText).toContain('Ship on Tuesday.')
    expect(shipText).not.toContain('Points: 3')
    expect(queried.rows).toHaveLength(3)
  })
})

describe('refusing archives', () => {
  it('[S137] refuses archives that reach outside themselves', async () => {
    const escaping = await runImport(colleague, colleagueOwn, { '../evil.md': strToU8('# Evil\n') })
    expect(escaping).toMatchObject({ phase: 'failed' })
    expect(escaping.error).toMatch(/outside/)
  })

  it('[S137] refuses archives that unpack to far more than they hold', async () => {
    const bomb = await runImport(colleague, colleagueOwn, lyingZip({ 'Big.md': new Uint8Array(2_000_000) }))
    expect(bomb).toMatchObject({ phase: 'failed', resumable: false })
    expect(bomb.error).toMatch(/far more than it takes up|more than can be brought in/)
  })

  it('[S137] refuses an export in several parts, a table that is too wide and an archive with nothing to bring in', async () => {
    const [parts, wide, empty] = await Promise.all([
      runImport(colleague, colleagueOwn, zipSync({ 'Part-1.zip': zipSync({ 'A.md': strToU8('# A') }), 'Part-2.zip': zipSync({ 'B.md': strToU8('# B') }) })),
      runImport(colleague, colleagueOwn, { 'Wide.csv': strToU8(Array.from({ length: 78 }, (_, i) => `c${i}`).join(',') + '\nx\n') }),
      runImport(colleague, colleagueOwn, { 'notes.rtf': strToU8('hello') }),
    ])
    expect(parts.error).toMatch(/several parts/)
    expect(wide).toMatchObject({ phase: 'failed', resumable: false })
    expect(wide.error).toMatch(/columns/)
    expect(empty).toMatchObject({ phase: 'failed' })
  })

  it('[S137] refuses bringing into a place the person may not change, and shows nobody else the imports', async () => {
    const [others] = await Promise.all([
      member.collection('imports').list({ limit: 10 }),
      expect(colleague.action('startImport', { parent: ids.own, archive: 'x' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(others).toEqual([])
  })
})

describe('steps of an import', () => {
  async function startNotes(title: string, count: number): Promise<{ place: string; state: ImportState }> {
    const files: Record<string, Uint8Array> = {}
    for (let i = 0; i < count; i++) files[`Note ${i}.md`] = strToU8(`# Note ${i}\n\nText ${i}.`)
    const [place, archive] = await Promise.all([
      colleague.action<Made>('createPage', { parent: colleagueOwn, title }).then((p) => p.id),
      colleague.files.upload(new Blob([zipSync(files)], { type: 'application/zip' }), { collection: 'imports', field: 'archive', name: 'notes.zip' }),
    ])
    return { place, state: await colleague.action<ImportState>('startImport', { parent: place, archive: archive.id }) }
  }

  const atOnce = prepared(() => startNotes('Imports at once', 2))

  it('[S138] makes each page once when steps run at the same time', async () => {
    const started = atOnce
    const place = started.place
    let state = started.state
    expect(state).toMatchObject({ phase: 'planning' })
    for (let i = 0; i < 20 && state.phase !== 'done'; i++) {
      const both = await Promise.all([colleague.action<ImportState>('runImport', { import: state.id }), colleague.action<ImportState>('runImport', { import: state.id })])
      state = both.find((b) => b.phase === 'done') ?? both.sort((a, b) => b.made + b.filled - (a.made + a.filled))[0]!
      if (state.phase === 'failed') break
    }
    expect(state).toMatchObject({ phase: 'done', made: 2, filled: 2 })
    const made = await colleague.collection('pages').list({ where: { parent: place, status: 'active' }, limit: 100 })
    expect(made.map((p) => p.title).sort()).toEqual(['Note 0', 'Note 1'])
    expect((await colleague.action<Read>('readPage', { page: made.find((p) => p.title === 'Note 1')!.id })).markdown).toContain('Text 1.')
  })

  const deletedOnTheWay = prepared(() => startNotes('Imports stopped', 3))

  it('[S138] stops where it was when its place is deleted on the way', async () => {
    const started = deletedOnTheWay
    let state = await colleague.action<ImportState>('runImport', { import: started.state.id })
    expect(state).toMatchObject({ phase: 'creating', total: 3 })
    state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state).toMatchObject({ phase: 'creating', made: 2 })
    await colleague.action('archivePage', { id: started.place })
    state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state).toMatchObject({ phase: 'failed', resumable: true, made: 2 })
  })

  const stopped = prepared(async () => {
    const { place, state: started } = await startNotes('Imports after a stop', 1)
    const running = await colleague.action<ImportState>('runImport', { import: started.id })
    await colleague.action('archivePage', { id: place })
    return { place, running, stopped: await colleague.action<ImportState>('runImport', { import: running.id }) }
  })

  it('[S138] goes on after a stop where it was', async () => {
    const { place, running } = stopped
    let state = stopped.stopped
    expect(running).toMatchObject({ phase: 'creating', total: 1 })
    expect(state).toMatchObject({ phase: 'failed', resumable: true })
    await colleague.action('restorePage', { id: place })
    state = await colleague.action<ImportState>('resumeImport', { import: state.id })
    expect(state.phase).toBe('creating')
    for (let i = 0; i < 10 && state.phase !== 'done' && state.phase !== 'failed'; i++) state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state).toMatchObject({ phase: 'done', made: 1, filled: 1 })
    expect((await colleague.collection('pages').list({ where: { parent: place, status: 'active' }, limit: 100 })).map((p) => p.title)).toEqual(['Note 0'])
  })

  const brought = prepared(async () => {
    const started = await startNotes('Imports to discard', 1)
    let state = started.state
    for (let i = 0; i < 10 && state.phase !== 'done' && state.phase !== 'failed'; i++) state = await colleague.action<ImportState>('runImport', { import: state.id })
    return { place: started.place, state }
  })

  it('[S138] deletes what an import made, and only for the person who brought it in', async () => {
    const { place, state } = brought
    expect(state.phase).toBe('done')
    await expect(member.action('discardImport', { import: state.id })).rejects.toMatchObject({ status: 404 })
    const gone = await colleague.action<ImportState & { deleted: number }>('discardImport', { import: state.id })
    expect(gone).toMatchObject({ phase: 'discarded', deleted: 1 })
    const [left] = await Promise.all([
      colleague.collection('pages').list({ where: { parent: place, status: 'active' }, limit: 100 }),
      expect(colleague.action('resumeImport', { import: state.id })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(left).toEqual([])
  })
})
