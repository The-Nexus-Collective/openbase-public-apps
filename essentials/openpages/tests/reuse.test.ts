import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import type { FileRef } from '@openbase/app-sdk'
import { as, client, people } from './helpers'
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

describe('templates, synced blocks, export and import', () => {
  const synced = async () => {
    const { own, company } = await employee.action<Entered>('enter', {})
    const source = (await employee.action<Made>('createPage', { parent: own, title: 'On-call rota' })).id
    await employee.action('editPage', { id: source, body: 'Week 48 is Kim.\n\nWeek 49 is Ola.' })
    const [first] = await blocksOf(employee, source)
    const host = (await employee.action<Made>('createPage', { parent: company, title: 'Team page' })).id
    await employee.action('editPage', { id: host, body: `Intro\n\n[On-call rota](/pages/${source}#${first!.id} "synced")` })
    return { own, company, source, block: first!.id, host }
  }

  it('[S131] makes a page from a template with today and the person put in, in a place the person may change', async () => {
    const ids = { ...(await employee.action<Entered>('enter', {})), template: '' }
    ids.template = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Standup @today' })).id
    await employee.action('editPage', { id: ids.template, body: 'Notes taken @today by @me.\n\nWrite to team@meetings.example, keep `@today` and @todays.\n\n```\n@today stays\n```\n\n- Yesterday\n- Today' })
    await employee.action('setTemplate', { page: ids.template, on: true })

    const listed = await colleague.action<{ templates: { id: string }[] }>('templates', {})
    expect(listed.templates.map((t) => t.id)).toContain(ids.template)

    const colleagueOwn = (await colleague.action<Entered>('enter', {})).own
    const made = await colleague.action<Made>('fromTemplate', { template: ids.template, parent: colleagueOwn, today: '2026-11-24' })
    expect(made.title).toBe('Standup 2026-11-24')
    const read = await colleague.action<Read>('readPage', { page: made.id })
    expect(read.markdown).toContain('Notes taken 2026-11-24 by')
    expect(read.markdown).toContain(`(person:${people.colleague.id})`)
    expect(read.markdown).toContain('team@meetings.example')
    expect(read.markdown).toContain('`@today`')
    expect(read.markdown).toContain('@todays')
    expect(read.markdown).toContain('@today stays')
    expect(read.markdown).not.toContain('Notes taken @today')
    const copy = await colleague.collection('pages').get(made.id)
    expect(copy?.template ?? null).toBeNull()
    expect(copy?.parent).toBe(colleagueOwn)
  })

  it('[S132] refuses a template the person may not read, and a place the person may not change', async () => {
    const ids = { ...(await employee.action<Entered>('enter', {})), template: '' }
    ids.template = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Standup' })).id
    await employee.action('setTemplate', { page: ids.template, on: true })
    const hidden = (await employee.action<Made>('createPage', { parent: ids.own, title: 'Private Template' })).id
    await employee.action('setTemplate', { page: hidden, on: true })
    const colleagueOwn = (await colleague.action<Entered>('enter', {})).own
    await expect(colleague.action('fromTemplate', { template: hidden, parent: colleagueOwn })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('fromTemplate', { template: ids.template, parent: ids.own })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('setTemplate', { page: hidden, on: false })).rejects.toMatchObject({ status: 404 })
    const plain = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Not a template' })).id
    await expect(colleague.action('fromTemplate', { template: plain, parent: colleagueOwn })).rejects.toMatchObject({ status: 404 })
  })

  it('[S133] starts new rows from a template row and leaves template rows out of views', async () => {
    const ids = { ...(await employee.action<Entered>('enter', {})), db: '', status: '', tplRow: '' }
    ids.db = (await employee.action<{ id: string }>('createDatabase', { parent: ids.company, title: 'Bugs' })).id
    const status = await employee.action<Property>('addProperty', { database: ids.db, name: 'Status', type: 'select', options: [{ label: 'New' }, { label: 'Fixed' }] })
    ids.status = status.id
    const fresh = status.options!.find((o) => o.label === 'New')!.id
    ids.tplRow = (await employee.action<{ id: string }>('addRow', { database: ids.db, title: 'Bug report', values: { [ids.status]: fresh } })).id
    await employee.action('editPage', { id: ids.tplRow, body: '## Steps to reproduce\n\nFound @today.' })
    await employee.action('setTemplate', { page: ids.tplRow, on: true })

    expect((await employee.action<Queried>('queryView', { database: ids.db })).rows).toEqual([])
    const fromTpl = await employee.action<{ id: string }>('addRow', { database: ids.db, template: ids.tplRow, today: '2026-11-24' })
    const rows = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    expect(rows.map((r) => r.id)).toEqual([fromTpl.id])
    expect(rows[0]).toMatchObject({ title: 'Bug report', values: { [ids.status]: fresh } })
    expect((await employee.action<Read>('readPage', { page: fromTpl.id })).markdown).toContain('Found 2026-11-24.')

    await employee.action('setDefaultTemplate', { database: ids.db, template: ids.tplRow })
    expect(await employee.action('rowTemplates', { database: ids.db })).toMatchObject({ defaultTemplate: ids.tplRow, templates: [{ id: ids.tplRow }] })
    const byDefault = await employee.action<{ id: string }>('addRow', { database: ids.db, title: 'Crash on save' })
    const blank = await employee.action<{ id: string }>('addRow', { database: ids.db, title: 'Typo', blank: true })
    const after = (await employee.action<Queried>('queryView', { database: ids.db })).rows
    expect(after.find((r) => r.id === byDefault.id)).toMatchObject({ title: 'Crash on save', values: { [ids.status]: fresh } })
    expect(after.find((r) => r.id === blank.id)?.values[ids.status] ?? null).toBeNull()
    await expect(colleague.action('setDefaultTemplate', { database: ids.db, template: blank.id })).rejects.toMatchObject({ status: 404 })
  })

  it('[S134] shows a block of another page where it is synced, and nothing of it to someone who may not read the source', async () => {
    const ids = await synced()
    const host = ids.host
    const placed = (await blocksOf(employee, host)).find((b) => b.type === 'synced') as unknown as { props: Record<string, string> }
    expect(placed.props).toMatchObject({ page: ids.source, block: ids.block })

    const seen = await employee.action<Synced>('syncedBlocks', { page: host })
    expect(seen.synced).toMatchObject([{ page: ids.source, block: ids.block, title: 'On-call rota', blocks: [{ id: ids.block, type: 'paragraph' }] }])
    const hidden = await colleague.action<Synced>('syncedBlocks', { page: host })
    expect(hidden.synced).toEqual([{ page: ids.source, block: ids.block, missing: true }])
    const asked = await colleague.action<Synced>('syncedBlocks', { page: host, extra: [{ page: ids.source, block: 'nope' }, { page: '../x', block: ids.block }] })
    expect(asked.synced.every((s) => 'missing' in s)).toBe(true)
    await expect(member.action('syncedBlocks', { page: ids.own })).rejects.toMatchObject({ status: 404 })
  })

  it('[S135] exports a page with the pages inside it, its pictures and its databases', async () => {
    const ids = await synced()
    const root = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Handbook' })).id
    const child = (await employee.action<Made>('createPage', { parent: root, title: 'Holidays' })).id
    await employee.action('editPage', { id: child, body: 'Ask your lead.' })
    const childSlug = (await employee.collection('pages').get(child))!.slug
    const file = await employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'logo.png' })
    await employee.action('attachAsset', { page: root, file })
    await employee.action('editPage', { id: root, body: `Welcome. See [[${childSlug}]].\n\n![Logo](file:${file.id})` })
    const requests = (await employee.action<{ id: string }>('createDatabase', { parent: root, title: 'Requests' })).id
    await employee.action('addProperty', { database: requests, name: 'Status', type: 'text' })
    const desks = await employee.action<{ id: string }>('addRow', { database: requests, title: 'More desks' })
    await employee.action('editPage', { id: desks.id, body: 'Two by the window.' })
    await employee.action('addRow', { database: requests, title: '=HYPERLINK("http://evil")' })
    await employee.action('createPage', { parent: root, title: '...' })
    await employee.action('createPage', { parent: root, title: 'logo.png' })
    await employee.action('movePage', { id: ids.host, parent: root })
    const draft = await employee.action<{ id: string }>('addRow', { database: requests, title: 'Draft request' })
    await employee.action('setTemplate', { page: draft.id, on: true })

    const out = await employee.action<Exported>('exportPages', { page: root, children: true })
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
    const hidden = await colleague.action<Exported>('exportPages', { page: ids.host })
    expect(hidden.pages[0]!.markdown).not.toContain('Week 48')
    await expect(colleague.action('exportPages', { page: ids.source })).rejects.toMatchObject({ status: 404 })
  })

  it('[S136] brings in a Notion export: pages inside pages, a database with typed properties, links and pictures', async () => {
    const a = '0123456789abcdef0123456789abcdef'
    const b = 'fedcba9876543210fedcba9876543210'
    const d = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const r = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const files: Record<string, Uint8Array> = {
      [`Wiki ${a}.md`]: strToU8(`# Wiki\n\nStart here. Read [Onboarding](Wiki%20${a}/Onboarding%20${b}.md).\n\n![diagram](Wiki%20${a}/diagram.png)\n`),
      [`Wiki ${a}/Onboarding ${b}.md`]: strToU8('# Onboarding\n\nDay one: laptop.\n'),
      [`Wiki ${a}/diagram.png`]: PIXEL,
      [`Wiki ${a}/Tasks ${d}.csv`]: strToU8('Name,Status,Points,Due,Done,Tags\nShip it,Doing,3,"November 24, 2026",Yes,"web, api"\nWrite docs,Todo,1,2026-11-30,No,web\nReview,Doing,2,,No,api\n'),
      [`Wiki ${a}/Tasks ${d}/Ship it ${r}.md`]: strToU8('# Ship it\n\nStatus: Doing\nPoints: 3\n\nShip on Tuesday.\n'),
    }
    const colleagueOwn = (await colleague.action<Entered>('enter', {})).own
    const state = await runImport(colleague, colleagueOwn, files)
    expect(state).toMatchObject({ phase: 'done', total: 6, error: null })

    const [wiki] = await colleague.collection('pages').list({ where: { parent: colleagueOwn, title: 'Wiki' }, limit: 1 })
    expect(wiki).toBeTruthy()
    const inside = await colleague.collection('pages').list({ where: { parent: wiki!.id }, limit: 10 })
    expect(inside.map((p) => p.title).sort()).toEqual(['Onboarding', 'Tasks'])
    const onboarding = inside.find((p) => p.title === 'Onboarding')!
    const wikiText = (await colleague.action<Read>('readPage', { page: wiki!.id })).markdown
    expect(wikiText).toContain(`[[${onboarding.slug}`)
    expect(wikiText).toMatch(/!\[diagram\]\(file:[^)]+\)/)

    const tasks = inside.find((p) => p.title === 'Tasks')!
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
    expect((await colleague.action<Read>('readPage', { page: ship.id })).markdown).toContain('Ship on Tuesday.')
    expect((await colleague.action<Read>('readPage', { page: ship.id })).markdown).not.toContain('Points: 3')
    expect(queried.rows).toHaveLength(3)
  })

  it('[S137] refuses archives that reach outside themselves or unpack to far more than they hold', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const colleagueOwn = (await colleague.action<Entered>('enter', {})).own
    const escaping = await runImport(colleague, colleagueOwn, { '../evil.md': strToU8('# Evil\n') })
    expect(escaping).toMatchObject({ phase: 'failed' })
    expect(escaping.error).toMatch(/outside/)
    const bomb = await runImport(colleague, colleagueOwn, lyingZip({ 'Big.md': new Uint8Array(2_000_000) }))
    expect(bomb).toMatchObject({ phase: 'failed', resumable: false })
    expect(bomb.error).toMatch(/far more than it takes up|more than can be brought in/)
    const parts = await runImport(colleague, colleagueOwn, zipSync({ 'Part-1.zip': zipSync({ 'A.md': strToU8('# A') }), 'Part-2.zip': zipSync({ 'B.md': strToU8('# B') }) }))
    expect(parts.error).toMatch(/several parts/)
    const wide = await runImport(colleague, colleagueOwn, { 'Wide.csv': strToU8(Array.from({ length: 78 }, (_, i) => `c${i}`).join(',') + '\nx\n') })
    expect(wide).toMatchObject({ phase: 'failed', resumable: false })
    expect(wide.error).toMatch(/columns/)
    const empty = await runImport(colleague, colleagueOwn, { 'notes.rtf': strToU8('hello') })
    expect(empty).toMatchObject({ phase: 'failed' })
    await expect(colleague.action('startImport', { parent: own, archive: 'x' })).rejects.toMatchObject({ status: 404 })
    const others = await member.collection('imports').list({ limit: 10 })
    expect(others).toEqual([])
  })

  async function importPlace(title: string) {
    const own = (await colleague.action<Entered>('enter', {})).own
    return (await colleague.action<Made>('createPage', { parent: own, title })).id
  }

  async function startNotes(place: string, count: number): Promise<ImportState> {
    const files: Record<string, Uint8Array> = {}
    for (let i = 0; i < count; i++) files[`Note ${i}.md`] = strToU8(`# Note ${i}\n\nText ${i}.`)
    const archive = await colleague.files.upload(new Blob([zipSync(files)], { type: 'application/zip' }), { collection: 'imports', field: 'archive', name: 'notes.zip' })
    return colleague.action<ImportState>('startImport', { parent: place, archive: archive.id })
  }

  it('[S138] makes each page once when steps run at the same time', async () => {
    const place = await importPlace('Imports at once')
    let state = await startNotes(place, 2)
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

  it('[S138] goes on after a stop where it was', async () => {
    const place = await importPlace('Imports after a stop')
    let state = await startNotes(place, 3)
    state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state).toMatchObject({ phase: 'creating', total: 3 })
    state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state).toMatchObject({ phase: 'creating', made: 2 })

    await colleague.action('archivePage', { id: place })
    state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state).toMatchObject({ phase: 'failed', resumable: true })
    await colleague.action('restorePage', { id: place })
    state = await colleague.action<ImportState>('resumeImport', { import: state.id })
    expect(state.phase).toBe('creating')
    for (let i = 0; i < 10 && state.phase !== 'done' && state.phase !== 'failed'; i++) state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state).toMatchObject({ phase: 'done', made: 3, filled: 3 })
    expect((await colleague.collection('pages').list({ where: { parent: place, status: 'active' }, limit: 100 })).map((p) => p.title).sort()).toEqual(['Note 0', 'Note 1', 'Note 2'])
  })

  it('[S138] deletes what an import made, and only for the person who brought it in', async () => {
    const place = await importPlace('Imports to discard')
    let state = await startNotes(place, 1)
    for (let i = 0; i < 10 && state.phase !== 'done' && state.phase !== 'failed'; i++) state = await colleague.action<ImportState>('runImport', { import: state.id })
    expect(state.phase).toBe('done')
    await expect(member.action('discardImport', { import: state.id })).rejects.toMatchObject({ status: 404 })
    const gone = await colleague.action<ImportState & { deleted: number }>('discardImport', { import: state.id })
    expect(gone).toMatchObject({ phase: 'discarded', deleted: 1 })
    expect(await colleague.collection('pages').list({ where: { parent: place, status: 'active' }, limit: 100 })).toEqual([])
    await expect(colleague.action('resumeImport', { import: state.id })).rejects.toMatchObject({ status: 409 })
  })
})
