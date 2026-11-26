import { describe, expect, it } from 'vitest'
import type { DiffPart } from '../openbase.app'
import type { PageUpdate } from '../server/updates'
import type { PageVersion, VersionDiff } from '../server/versions'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')

const json = (envelope: unknown) => new Blob([JSON.stringify(envelope)], { type: 'application/json' })
const para = (id: string, words: string) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text: words, styles: {} }], children: [] })
const added = (parts: DiffPart[]) => parts.filter((p) => p.op === 'added').map((p) => p.text.trim())
const removed = (parts: DiffPart[]) => parts.filter((p) => p.op === 'removed').map((p) => p.text.trim())

describe('updates and version history of a page', () => {
  async function offsitePlan() {
    const own = (await employee.action<Entered>('enter', {})).own
    const page = (await employee.action<Made>('createPage', { parent: own, title: 'Offsite Plan' })).id
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id], editors: [people.manager.id] })
    await employee.action('editPage', { id: page, body: 'We meet on Monday.' })
    await manager.action('editPage', { id: page, body: 'We meet on Tuesday.' })
    await manager.action('renamePage', { id: page, title: 'Offsite Plan 2027' })
    await employee.action('setPageLook', { id: page, icon: '🏕️' })
    return page
  }

  async function saveFromEditor(page: string) {
    const file = await employee.files.upload(json({ v: 1, blocks: [para('p1', 'We meet on Wednesday.')], provenance: {} }), { collection: 'pages', field: 'content', name: 'page.json' })
    await employee.collection('pages').update(page, { content: file })
    await settle()
    await client.triggers.fire('extract', `extract:${page}`)
    await settle()
    return file
  }

  it('keeps each change of the text, the title and the icon with who made it, for everyone who reads the page', async () => {
    const page = await offsitePlan()

    const { updates } = await colleague.action<{ updates: PageUpdate[] }>('pageUpdates', { page })
    expect(updates.map((u) => [u.kind, u.by])).toEqual([
      ['icon', people.employee.id],
      ['title', people.manager.id],
      ['text', people.manager.id],
      ['text', people.employee.id],
    ])
    expect(updates[0]).toMatchObject({ before: null, after: '🏕️' })
    expect(updates[1]).toMatchObject({ before: 'Offsite Plan', after: 'Offsite Plan 2027' })
    expect([added(updates[2]!.diff), removed(updates[2]!.diff)]).toEqual([['Tuesday.'], ['Monday.']])
    expect(updates[2]!.file).toBe((await employee.collection('pages').get(page))!.content!.id)
    await expect(as('member').action('pageUpdates', { page })).rejects.toMatchObject({ status: 404 })
  })

  it('notes a change saved from the editor once its text is written', async () => {
    const page = await offsitePlan()
    const file = await saveFromEditor(page)
    const [last] = (await employee.action<{ updates: PageUpdate[] }>('pageUpdates', { page })).updates
    expect(last).toMatchObject({ kind: 'text', by: people.employee.id, file: file.id })
    expect(added(last!.diff)).toEqual(['Wednesday.'])
  })

  it('lists the versions, names and unnames one, and shows what a version changed', async () => {
    const page = await offsitePlan()
    await saveFromEditor(page)
    const { versions } = await colleague.action<{ versions: PageVersion[] }>('versionHistory', { page })
    expect(versions.length).toBeGreaterThanOrEqual(3)
    expect(versions[0]).toMatchObject({ current: true, by: people.employee.id, name: null })
    const older = versions[1]!.id

    await expect(colleague.action('nameVersion', { page, file: older, name: 'Before the move' })).rejects.toMatchObject({ status: 403 })
    await expect(manager.action('nameVersion', { page, file: 'not-a-version', name: 'X' })).rejects.toMatchObject({ status: 404 })
    expect(await manager.action('nameVersion', { page, file: older, name: '  Before   the move ' })).toEqual({ file: older, name: 'Before the move' })
    expect((await colleague.action<{ versions: PageVersion[] }>('versionHistory', { page })).versions[1]!.name).toBe('Before the move')

    const diff = await colleague.action<VersionDiff>('versionDiff', { page, file: versions[0]!.id })
    expect(diff).toMatchObject({ file: versions[0]!.id, before: older, changed: ['p1'] })
    expect(diff.changes).toBeGreaterThan(0)
    expect(added(diff.diff)).toContain('Wednesday.')
    await expect(colleague.action('versionDiff', { page, file: 'not-a-version' })).rejects.toMatchObject({ status: 404 })

    expect(await manager.action('nameVersion', { page, file: older, name: '' })).toEqual({ file: older, name: null })
    expect((await colleague.action<{ versions: PageVersion[] }>('versionHistory', { page })).versions[1]!.name).toBeNull()
  })
})
