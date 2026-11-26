import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Property = { id: string; name: string; type: string; slot: string }
type View = { id: string; type: string; dateBy: string | null; endBy: string | null; coverBy: 'page' | 'none' }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { view: View; views: View[]; rows: Row[]; linked: Record<string, { title: string }>; covers: Record<string, { id: string }> }
type Preview = { id: string; title: string; columns: string[]; rows: { id: string; title: string; cells: string[] }[]; total: number }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const picture = () => new Blob([PIXEL], { type: 'image/png' })

async function plan() {
  const { company } = await employee.action<{ company: string }>('enter', {})
  const db = (await employee.action<Made>('createDatabase', { parent: company, title: 'Timeline Plan', setup: { properties: [{ name: 'Starts', type: 'date' }, { name: 'Finishes', type: 'date' }, { name: 'Review', type: 'date' }], views: [] } })).id
  const listed = await employee.action<{ properties: Property[] }>('queryView', { database: db })
  return { db, prop: Object.fromEntries(listed.properties.map((p) => [p.name, p.id])) as Record<'Starts' | 'Finishes' | 'Review', string> }
}

describe('database views', () => {
  async function releasePlan() {
    const ids = { company: '', own: '', db: '', start: '', finish: '', size: '', row: '', other: '' }
    const entered = await employee.action<{ own: string; company: string }>('enter', {})
    ids.company = entered.company
    ids.own = entered.own
    ids.db = (await employee.action<Made>('createDatabase', { parent: ids.company, title: 'Release Plan' })).id
    ids.size = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Size', type: 'number' })).id
    ids.start = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Starts', type: 'date' })).id
    ids.finish = (await employee.action<Property>('addProperty', { database: ids.db, name: 'Finishes', type: 'date' })).id
    ids.row = (await employee.action<Made>('addRow', { database: ids.db, title: 'Beta', values: { [ids.start]: '2026-12-01', [`${ids.start}:end`]: '2026-12-03', [ids.size]: 2 } })).id
    return ids
  }

  it('[S118] places a calendar by a date property, and moving an entry sets its dates', async () => {
    const ids = await releasePlan()
    const calendar = await employee.action<View>('createView', { database: ids.db, name: 'Calendar', type: 'calendar' })
    expect(calendar.dateBy).toBe(ids.start)
    await expect(employee.action('createView', { database: ids.db, name: 'Wrong', type: 'calendar', dateBy: ids.size })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('updateView', { view: calendar.id, dateBy: ids.finish })).resolves.toMatchObject({ dateBy: ids.finish })
    await colleague.action('updateView', { view: calendar.id, dateBy: ids.start })
    const moved = await colleague.action<Record<string, unknown>>('setCells', { row: ids.row, values: { [ids.start]: '2026-12-08', [`${ids.start}:end`]: '2026-12-10' } })
    expect(moved[ids.start]).toEqual({ start: '2026-12-08', end: '2026-12-10' })
    await expect(colleague.action('setCells', { row: ids.row, values: { [ids.start]: '2026-12-01', [ids.size]: 'many' } })).rejects.toMatchObject({ status: 422 })
    const mine = (await employee.action<Made>('createDatabase', { parent: ids.own, title: 'Own Plan' })).id
    const when = (await employee.action<Property>('addProperty', { database: mine, name: 'When', type: 'date' })).id
    const own = (await employee.action<Made>('addRow', { database: mine, title: 'Own row' })).id
    await expect(member.action('setCells', { row: own, values: { [when]: '2026-12-01' } })).rejects.toMatchObject({ status: 404 })
    const q = await colleague.action<Queried>('queryView', { database: ids.db, view: calendar.id })
    expect(q.view).toMatchObject({ type: 'calendar', dateBy: ids.start })
    expect(q.rows.map((r) => r.values[ids.start])).toEqual([{ start: '2026-12-08', end: '2026-12-10' }])
  })

  it('[S119] ends a timeline by a second date property, never by the one it starts by', async () => {
    const { db, prop } = await plan()
    const timeline = await employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', endBy: prop.Finishes })
    expect(timeline).toMatchObject({ dateBy: prop.Starts, endBy: prop.Finishes })
    await expect(employee.action('updateView', { view: timeline.id, endBy: prop.Starts })).rejects.toMatchObject({ status: 422 })
    expect(await employee.action<View>('updateView', { view: timeline.id, dateBy: prop.Finishes })).toMatchObject({ dateBy: prop.Finishes, endBy: null })
  })

  it('[S119] moves the start and the end of a timeline entry at once', async () => {
    const { db, prop } = await plan()
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Beta', values: { [prop.Starts]: '2026-12-01', [`${prop.Starts}:end`]: '2026-12-03' } })).id
    const timeline = await employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', endBy: prop.Finishes })
    await employee.action('setCells', { row, values: { [prop.Starts]: '2026-12-14', [prop.Finishes]: '2026-12-20', [`${prop.Finishes}:end`]: '2026-12-22' } })
    const [seen] = (await colleague.action<Queried>('queryView', { database: db, view: timeline.id })).rows
    expect([seen!.values[prop.Starts], seen!.values[prop.Finishes]]).toEqual([{ start: '2026-12-14', end: null }, { start: '2026-12-20', end: '2026-12-22' }])
  })

  it('[S119] keeps the dates of a timeline sound as its type changes', async () => {
    const { db, prop } = await plan()
    const timeline = await employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', endBy: prop.Finishes })
    expect(await employee.action<View>('updateView', { view: timeline.id, type: 'calendar' })).toMatchObject({ dateBy: prop.Starts, endBy: null })
    expect(await employee.action<View>('updateView', { view: timeline.id, type: 'table' })).toMatchObject({ dateBy: null, endBy: null })
    expect(await employee.action<View>('updateView', { view: timeline.id, type: 'timeline', endBy: prop.Finishes })).toMatchObject({ dateBy: prop.Starts, endBy: prop.Finishes })
    expect(await employee.action<View>('updateView', { view: timeline.id, clearEnd: true })).toMatchObject({ endBy: null })
  })

  it('[S119] keeps the dates of a timeline sound as its date properties are deleted', async () => {
    const { db, prop } = await plan()
    const timeline = await employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', endBy: prop.Finishes })
    const viewNow = async () => (await employee.action<Queried>('queryView', { database: db, view: timeline.id })).view
    await employee.action('deleteProperty', { database: db, property: prop.Finishes })
    expect(await viewNow()).toMatchObject({ dateBy: prop.Starts, endBy: null })
    await employee.action('deleteProperty', { database: db, property: prop.Starts })
    expect(await viewNow()).toMatchObject({ dateBy: prop.Review, endBy: null })
    await employee.action('deleteProperty', { database: db, property: prop.Review })
    expect(await viewNow()).toMatchObject({ dateBy: null, endBy: null })
  })

  it('[S120] shows the cover of each row on a gallery card to everyone who may read the row', async () => {
    const ids = await releasePlan()
    const file = await employee.files.upload(picture(), { collection: 'assets', field: 'file', name: 'beta.png' })
    const asset = await employee.action<Made>('attachAsset', { page: ids.row, file })
    await employee.action('setPageLook', { id: ids.row, cover: asset.id })
    const gallery = await employee.action<View>('createView', { database: ids.db, name: 'Gallery', type: 'gallery' })
    expect(gallery.coverBy).toBe('page')
    const seen = await colleague.action<Queried>('queryView', { database: ids.db, view: gallery.id })
    expect(seen.covers[ids.row]?.id).toBe(file.id)
    await employee.action('updateView', { view: gallery.id, coverBy: 'none' })
    expect((await colleague.action<Queried>('queryView', { database: ids.db, view: gallery.id })).covers).toEqual({})
  })

  it('[S121] names linked rows only when the reader may read them', async () => {
    const ids = await releasePlan()
    const shared = (await employee.action<Made>('createDatabase', { parent: ids.company, title: 'Customers' })).id
    const acme = (await employee.action<Made>('addRow', { database: shared, title: 'Acme' })).id
    const secret = (await employee.action<Made>('createDatabase', { parent: ids.own, title: 'Private Leads' })).id
    const lead = (await employee.action<Made>('addRow', { database: secret, title: 'Quiet lead' })).id
    const customer = await employee.action<Property>('addProperty', { database: ids.db, name: 'Customer', type: 'relation', relation: shared })
    const leadOf = await employee.action<Property>('addProperty', { database: ids.db, name: 'Lead', type: 'relation', relation: secret })
    await employee.action('setCell', { row: ids.row, property: customer.id, value: [acme] })
    await employee.action('setCell', { row: ids.row, property: leadOf.id, value: [lead] })
    expect((await employee.action<Queried>('queryView', { database: ids.db })).linked).toMatchObject({ [acme]: { title: 'Acme' }, [lead]: { title: 'Quiet lead' } })
    const theirs = await colleague.action<Queried>('queryView', { database: ids.db })
    expect(theirs.linked[acme]?.title).toBe('Acme')
    expect(theirs.linked[lead]).toBeUndefined()
    await employee.action('archivePage', { id: acme })
    expect((await colleague.action<Queried>('queryView', { database: ids.db })).linked[acme]).toBeUndefined()
  })

  it('[S122] shows the databases inside a page as its editor shows them inline, only those the reader may read', async () => {
    const ids = await employee.action<{ own: string; company: string }>('enter', {})
    const page = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Launch Notes' })).id
    const inline = (await employee.action<Made>('createDatabase', { parent: page, title: 'Checklist' })).id
    const owner = await employee.action<Property>('addProperty', { database: inline, name: 'Owner', type: 'person' })
    const done = await employee.action<Property>('addProperty', { database: inline, name: 'Done', type: 'checkbox' })
    await employee.action('addRow', { database: inline, title: 'Write notes', values: { [owner.id]: [people.colleague.id], [done.id]: true } })
    await employee.action('addRow', { database: inline, title: 'Send notes' })
    const read = await colleague.action<{ databases: Preview[] }>('databasePreviews', { page })
    expect(read.databases).toHaveLength(1)
    expect(read.databases[0]).toMatchObject({ id: inline, title: 'Checklist', columns: ['Owner', 'Done'], total: 2 })
    expect(read.databases[0]!.rows.map((r) => [r.title, r.cells[1]])).toEqual([['Write notes', '✓'], ['Send notes', '']])
    expect(read.databases[0]!.rows[0]!.cells[0]).not.toBe('')
    const mine = (await employee.action<Made>('createPage', { parent: ids.own, title: 'My Notes' })).id
    await employee.action('createDatabase', { parent: mine, title: 'Mine' })
    await expect(member.action('databasePreviews', { page: mine })).rejects.toMatchObject({ status: 404 })
    expect((await employee.action<{ databases: Preview[] }>('databasePreviews', { page: mine })).databases.map((d) => d.title)).toEqual(['Mine'])
  })
})
