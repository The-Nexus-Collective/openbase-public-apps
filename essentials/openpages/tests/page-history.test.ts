import { beforeAll, describe, expect, it } from 'vitest'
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
  let own = ''
  beforeAll(async () => {
    own = (await employee.action<Entered>('enter', {})).own
  })

  async function editedTwice() {
    const page = (await employee.action<Made>('createPage', { parent: own, title: 'Offsite Plan' })).id
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id], editors: [people.manager.id] })
    const first = await employee.action<{ content: { id: string } }>('editPage', { id: page, body: 'We meet on Monday.' })
    await manager.action('editPage', { id: page, body: 'We meet on Tuesday.' })
    return { page, older: first.content.id }
  }

  async function offsitePlan() {
    const { page } = await editedTwice()
    await manager.action('renamePage', { id: page, title: 'Offsite Plan 2027' })
    await employee.action('setPageLook', { id: page, icon: '🏕️' })
    return page
  }

  const upload = () => employee.files.upload(json({ v: 1, blocks: [para('p1', 'We meet on Wednesday.')], provenance: {} }), { collection: 'pages', field: 'content', name: 'page.json' })

  async function savedFromEditor() {
    const { page } = await editedTwice()
    await employee.collection('pages').update(page, { content: await upload() })
    return page
  }

  it('keeps each change of the text, the title and the icon with who made it, for everyone who reads the page', async () => {
    const page = await offsitePlan()

    const [{ updates }, read] = await Promise.all([
      colleague.action<{ updates: PageUpdate[] }>('pageUpdates', { page }),
      employee.collection('pages').get(page),
      expect(as('member').action('pageUpdates', { page })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(updates.map((u) => [u.kind, u.by])).toEqual([
      ['icon', people.employee.id],
      ['title', people.manager.id],
      ['text', people.manager.id],
      ['text', people.employee.id],
    ])
    expect(updates[0]).toMatchObject({ before: null, after: '🏕️' })
    expect(updates[1]).toMatchObject({ before: 'Offsite Plan', after: 'Offsite Plan 2027' })
    expect([added(updates[2]!.diff), removed(updates[2]!.diff)]).toEqual([['Tuesday.'], ['Monday.']])
    expect(updates[2]!.file).toBe(read!.content!.id)
  })

  describe('a change saved from the editor', () => {
    const at = { page: '', file: '' }
    beforeAll(async () => {
      const page = (await employee.action<Made>('createPage', { parent: own, title: 'Offsite Plan' })).id
      const [, file] = await Promise.all([employee.action('editPage', { id: page, body: 'We meet on Tuesday.' }), upload()])
      await employee.collection('pages').update(page, { content: file })
      await settle()
      Object.assign(at, { page, file: file.id })
    })

    it('notes a change saved from the editor once its text is written', async () => {
      const { page, file } = at
      await client.triggers.fire('extract', `extract:${page}`)
      await settle()
      const [last] = (await employee.action<{ updates: PageUpdate[] }>('pageUpdates', { page })).updates
      expect(last).toMatchObject({ kind: 'text', by: people.employee.id, file })
      expect(added(last!.diff)).toEqual(['Wednesday.'])
    })
  })

  describe('a page saved from the editor after two edits', () => {
    let page = ''
    beforeAll(async () => {
      page = await savedFromEditor()
      await settle()
    })

    it('lists the versions and shows what a version changed', async () => {
      const { versions } = await colleague.action<{ versions: PageVersion[] }>('versionHistory', { page })
      expect(versions.length).toBeGreaterThanOrEqual(3)
      expect(versions[0]).toMatchObject({ current: true, by: people.employee.id, name: null })
      const older = versions[1]!.id

      const [diff] = await Promise.all([
        colleague.action<VersionDiff>('versionDiff', { page, file: versions[0]!.id }),
        expect(colleague.action('versionDiff', { page, file: 'not-a-version' })).rejects.toMatchObject({ status: 404 }),
      ])
      expect(diff).toMatchObject({ file: versions[0]!.id, before: older, changed: ['p1'] })
      expect(diff.changes).toBeGreaterThan(0)
      expect(added(diff.diff)).toContain('Wednesday.')
    })
  })

  it('names a version', async () => {
    const { page, older } = await editedTwice()
    const [named] = await Promise.all([
      manager.action('nameVersion', { page, file: older, name: '  Before   the move ' }),
      expect(colleague.action('nameVersion', { page, file: older, name: 'Before the move' })).rejects.toMatchObject({ status: 403 }),
      expect(manager.action('nameVersion', { page, file: 'not-a-version', name: 'X' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(named).toEqual({ file: older, name: 'Before the move' })
    expect((await colleague.action<{ versions: PageVersion[] }>('versionHistory', { page })).versions[1]).toMatchObject({ id: older, name: 'Before the move' })
  })

  it('unnames a version', async () => {
    const { page, older } = await editedTwice()
    await manager.action('nameVersion', { page, file: older, name: 'Before the move' })
    expect(await manager.action('nameVersion', { page, file: older, name: '' })).toEqual({ file: older, name: null })
    expect((await colleague.action<{ versions: PageVersion[] }>('versionHistory', { page })).versions[1]!.name).toBeNull()
  })
})
