import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people, prepared, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; name: string; type: string; slot: string }
type View = { id: string; type: string; dateBy: string | null; endBy: string | null; coverBy: 'page' | 'none' }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { view: View; views: View[]; rows: Row[]; linked: Record<string, { title: string }>; covers: Record<string, { id: string }>; properties: Property[] }
type Preview = { id: string; title: string; columns: string[]; rows: { id: string; title: string; cells: string[] }[]; total: number }
type Entered = { own: string; company: string }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const picture = () => new Blob([PIXEL], { type: 'image/png' })

let entered: Promise<Entered> | undefined
const places = () => (entered ??= employee.action<Entered>('enter', {}))
beforeAll(async () => {
  await places()
})

async function databaseWith(parent: string, title: string, properties: { name: string; type: string }[]) {
  const db = (await employee.action<Made>('createDatabase', { parent, title, setup: { properties, views: [] } })).id
  const listed = await employee.action<Queried>('queryView', { database: db })
  return { db, prop: Object.fromEntries(listed.properties.map((p) => [p.name, p.id])) as Record<string, string> }
}

const plan = async (names = ['Starts', 'Finishes', 'Review']) => databaseWith((await places()).company, 'Timeline Plan', names.map((name) => ({ name, type: 'date' })))

describe('database views', () => {
  async function releasePlan() {
    const { company, own } = await places()
    const db = (await employee.action<Made>('createDatabase', { parent: company, title: 'Release Plan', setup: { properties: [{ name: 'Size', type: 'number' }, { name: 'Starts', type: 'date' }, { name: 'Finishes', type: 'date' }], views: [] } })).id
    const prop = Object.fromEntries((await employee.action<Queried>('queryView', { database: db })).properties.map((p) => [p.name, p.id])) as Record<string, string>
    const ids = { company, own, db, size: prop.Size!, start: prop.Starts!, finish: prop.Finishes!, row: '' }
    const [row, calendar] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Beta', values: { [ids.start]: '2026-12-01', [`${ids.start}:end`]: '2026-12-03', [ids.size]: 2 } }),
      employee.action<View>('createView', { database: db, name: 'Calendar', type: 'calendar' }),
    ])
    ids.row = row.id
    return { ids, calendar }
  }

  let released: ReturnType<typeof releasePlan> | undefined
  const sharedRelease = () => (released ??= releasePlan())
  beforeAll(async () => {
    await sharedRelease()
  })

  async function ownRow() {
    const { db, prop } = await databaseWith((await places()).own, 'Own Plan', [{ name: 'When', type: 'date' }])
    const own = (await employee.action<Made>('addRow', { database: db, title: 'Own row' })).id
    return { own, when: prop.When! }
  }

  it('[S118] places a calendar by a date property', async () => {
    const { ids, calendar } = await sharedRelease()
    expect(calendar.dateBy).toBe(ids.start)
    const changeBack = async () => {
      await expect(colleague.action('updateView', { view: calendar.id, dateBy: ids.finish })).resolves.toMatchObject({ dateBy: ids.finish })
      await colleague.action('updateView', { view: calendar.id, dateBy: ids.start })
    }
    await Promise.all([expect(employee.action('createView', { database: ids.db, name: 'Wrong', type: 'calendar', dateBy: ids.size })).rejects.toMatchObject({ status: 422 }), changeBack()])
  })

  it('[S118] moving a calendar entry sets its dates', async () => {
    const memberRefused = async () => {
      const { own, when } = await ownRow()
      await expect(member.action('setCells', { row: own, values: { [when]: '2026-12-01' } })).rejects.toMatchObject({ status: 404 })
    }
    const moveEntry = async () => {
      const { ids, calendar } = await sharedRelease()
      const moved = await colleague.action<Record<string, unknown>>('setCells', { row: ids.row, values: { [ids.start]: '2026-12-08', [`${ids.start}:end`]: '2026-12-10' } })
      expect(moved[ids.start]).toEqual({ start: '2026-12-08', end: '2026-12-10' })
      const [q] = await Promise.all([
        colleague.action<Queried>('queryView', { database: ids.db, view: calendar.id }),
        expect(colleague.action('setCells', { row: ids.row, values: { [ids.start]: '2026-12-01', [ids.size]: 'many' } })).rejects.toMatchObject({ status: 422 }),
      ])
      expect(q.view).toMatchObject({ type: 'calendar', dateBy: ids.start })
      expect(q.rows.map((r) => r.values[ids.start])).toEqual([{ start: '2026-12-08', end: '2026-12-10' }])
    }
    await Promise.all([memberRefused(), moveEntry()])
  })

  const timelines = prepared(plan)

  it('[S119] ends a timeline by a second date property, never by the one it starts by', async () => {
    const { db, prop } = timelines
    const timeline = await employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', endBy: prop.Finishes })
    expect(timeline).toMatchObject({ dateBy: prop.Starts, endBy: prop.Finishes })
    await expect(employee.action('updateView', { view: timeline.id, endBy: prop.Starts })).rejects.toMatchObject({ status: 422 })
    expect(await employee.action<View>('updateView', { view: timeline.id, dateBy: prop.Finishes })).toMatchObject({ dateBy: prop.Finishes, endBy: null })
  })

  it('[S119] moves the start and the end of a timeline entry at once', async () => {
    const { db, prop } = timelines
    const [row, timeline] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Beta', values: { [prop.Starts!]: '2026-12-01', [`${prop.Starts}:end`]: '2026-12-03' } }).then((r) => r.id),
      employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', endBy: prop.Finishes }),
    ])
    await employee.action('setCells', { row, values: { [prop.Starts!]: '2026-12-14', [prop.Finishes!]: '2026-12-20', [`${prop.Finishes}:end`]: '2026-12-22' } })
    const [seen] = (await colleague.action<Queried>('queryView', { database: db, view: timeline.id })).rows
    expect([seen!.values[prop.Starts!], seen!.values[prop.Finishes!]]).toEqual([{ start: '2026-12-14', end: null }, { start: '2026-12-20', end: '2026-12-22' }])
  })

  it('[S119] keeps the dates of a timeline sound as it becomes a calendar and a table, and of a table as it becomes a timeline and its end is cleared', async () => {
    const { db, prop } = timelines
    const [timeline, table] = await Promise.all([
      employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', endBy: prop.Finishes }),
      employee.action<View>('createView', { database: db, name: 'Table', type: 'table' }),
    ])
    const [calendar, widened] = await Promise.all([
      employee.action<View>('updateView', { view: timeline.id, type: 'calendar' }),
      employee.action<View>('updateView', { view: table.id, type: 'timeline', endBy: prop.Finishes }),
    ])
    expect(calendar).toMatchObject({ dateBy: prop.Starts, endBy: null })
    expect(widened).toMatchObject({ dateBy: prop.Starts, endBy: prop.Finishes })
    const [flat, cleared] = await Promise.all([
      employee.action<View>('updateView', { view: timeline.id, type: 'table' }),
      employee.action<View>('updateView', { view: table.id, clearEnd: true }),
    ])
    expect(flat).toMatchObject({ dateBy: null, endBy: null })
    expect(cleared).toMatchObject({ endBy: null })
  })

  const shrinking = prepared(async () => {
    const timelineOf = async (names: string[]) => {
      const { db, prop } = await plan(names)
      const timeline = await employee.action<View>('createView', { database: db, name: 'Timeline', type: 'timeline', ...(prop.Finishes ? { endBy: prop.Finishes } : {}) })
      const after = async (deleted: string) => {
        await employee.action('deleteProperty', { database: db, property: prop[deleted] })
        return (await employee.action<Queried>('queryView', { database: db, view: timeline.id })).view
      }
      return { prop, after }
    }
    const [ends, starts, last] = await Promise.all([timelineOf(['Starts', 'Finishes', 'Review']), timelineOf(['Starts', 'Review']), timelineOf(['Review'])])
    return { ends, starts, last }
  })

  it('[S119] keeps the dates of a timeline sound as the date property it ends by, then the one it starts by, then its last date property is deleted', async () => {
    const { ends, starts, last } = shrinking
    const [noEnd, byReview, none] = await Promise.all([ends.after('Finishes'), starts.after('Starts'), last.after('Review')])
    expect(noEnd).toMatchObject({ dateBy: ends.prop.Starts, endBy: null })
    expect(byReview).toMatchObject({ dateBy: starts.prop.Review, endBy: null })
    expect(none).toMatchObject({ dateBy: null, endBy: null })
  })

  async function galleryWithCover() {
    const { company } = await places()
    const [db, file] = await Promise.all([
      employee.action<Made>('createDatabase', { parent: company, title: 'Release Plan' }).then((d) => d.id),
      employee.files.upload(picture(), { collection: 'assets', field: 'file', name: 'beta.png' }),
    ])
    const coveredRow = async () => {
      const row = (await employee.action<Made>('addRow', { database: db, title: 'Beta' })).id
      const asset = await employee.action<Made>('attachAsset', { page: row, file })
      await employee.action('setPageLook', { id: row, cover: asset.id })
      return row
    }
    const [row, gallery] = await Promise.all([coveredRow(), employee.action<View>('createView', { database: db, name: 'Gallery', type: 'gallery' })])
    return { db, file, row, gallery }
  }

  it('[S120] shows the cover of each row on a gallery card to everyone who may read the row, and no covers on a gallery set to show none', async () => {
    const { db, file, row, gallery } = await galleryWithCover()
    expect(gallery.coverBy).toBe('page')
    const seen = await colleague.action<Queried>('queryView', { database: db, view: gallery.id })
    expect(seen.covers[row]?.id).toBe(file.id)
    await employee.action('updateView', { view: gallery.id, coverBy: 'none' })
    expect((await colleague.action<Queried>('queryView', { database: db, view: gallery.id })).covers).toEqual({})
  })

  async function linkedRows() {
    const { company, own } = await places()
    const madeIn = async (parent: string, title: string, row: string) => {
      const db = (await employee.action<Made>('createDatabase', { parent, title })).id
      return { db, row: (await employee.action<Made>('addRow', { database: db, title: row })).id }
    }
    const [main, customers, leads] = await Promise.all([madeIn(company, 'Release Plan', 'Beta'), madeIn(company, 'Customers', 'Acme'), madeIn(own, 'Private Leads', 'Quiet lead')])
    const customer = await employee.action<Property>('addProperty', { database: main.db, name: 'Customer', type: 'relation', relation: customers.db })
    return { db: main.db, row: main.row, acme: customers.row, lead: leads.row, leads: leads.db, customer }
  }

  const linked = prepared(async () => {
    const { db, row, acme, lead, leads, customer } = await linkedRows()
    const leadOf = await employee.action<Property>('addProperty', { database: db, name: 'Lead', type: 'relation', relation: leads })
    await employee.action('setCells', { row, values: { [customer.id]: [acme], [leadOf.id]: [lead] } })
    return { db, acme, lead }
  })

  it('[S121] names linked rows only when the reader may read them, and stops naming a linked row once it is deleted', async () => {
    const { db, acme, lead } = linked
    const [mine, theirs] = await Promise.all([employee.action<Queried>('queryView', { database: db }), colleague.action<Queried>('queryView', { database: db })])
    expect(mine.linked).toMatchObject({ [acme]: { title: 'Acme' }, [lead]: { title: 'Quiet lead' } })
    expect(theirs.linked[acme]?.title).toBe('Acme')
    expect(theirs.linked[lead]).toBeUndefined()
    await employee.action('archivePage', { id: acme })
    expect((await colleague.action<Queried>('queryView', { database: db })).linked[acme]).toBeUndefined()
  })

  const previews = prepared(async () => {
    const ids = await places()
    const checklist = async () => {
      const page = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Launch Notes' })).id
      const { db: inline, prop } = await databaseWith(page, 'Checklist', [{ name: 'Owner', type: 'person' }, { name: 'Done', type: 'checkbox' }])
      return { page, inline, owner: prop.Owner!, done: prop.Done! }
    }
    const [{ page, inline, owner, done }, mine] = await Promise.all([
      checklist(),
      (async () => {
        const made = (await employee.action<Made>('createPage', { parent: ids.own, title: 'My Notes' })).id
        await employee.action('createDatabase', { parent: made, title: 'Mine' })
        return made
      })(),
    ])
    await employee.action('addRow', { database: inline, title: 'Write notes', values: { [owner]: [people.colleague.id], [done]: true } })
    await employee.action('addRow', { database: inline, title: 'Send notes' })
    return { page, inline, mine }
  })

  it('[S122] shows the databases inside a page as its editor shows them inline, only those the reader may read', async () => {
    const { page, inline, mine } = previews
    const [read, , ours] = await Promise.all([
      colleague.action<{ databases: Preview[] }>('databasePreviews', { page }),
      expect(member.action('databasePreviews', { page: mine })).rejects.toMatchObject({ status: 404 }),
      employee.action<{ databases: Preview[] }>('databasePreviews', { page: mine }),
    ])
    expect(read.databases).toHaveLength(1)
    expect(read.databases[0]).toMatchObject({ id: inline, title: 'Checklist', columns: ['Owner', 'Done'], total: 2 })
    expect(read.databases[0]!.rows.map((r) => [r.title, r.cells[1]])).toEqual([['Write notes', '✓'], ['Send notes', '']])
    expect(read.databases[0]!.rows[0]!.cells[0]).not.toBe('')
    expect(ours.databases.map((d) => d.title)).toEqual(['Mine'])
  })

  it('finds a linked database the editor names at the end of a page whose text is too long to keep whole', async () => {
    const { company } = await places()
    const paragraph = (i: number) => ({ id: `p${i}`, type: 'paragraph', props: {}, content: [{ type: 'text', text: `${i}. ${'ж'.repeat(1_000)}`, styles: {} }], children: [] })
    const [page, db] = await Promise.all([employee.action<Made>('createPage', { parent: company, title: 'Long Notes' }).then((m) => m.id), employee.action<Made>('createDatabase', { parent: company, title: 'Far Tasks' }).then((m) => m.id)])
    const envelope = { v: 1, blocks: [...Array.from({ length: 40 }, (_, i) => paragraph(i)), { id: 'far', type: 'linkedView', props: { page: db, title: 'Far Tasks' }, content: [], children: [] }], provenance: {} }
    const file = await employee.files.upload(new Blob([JSON.stringify(envelope)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })
    await employee.collection('pages').update(page, { content: file })
    await settle()
    await client.triggers.fire('extract', `extract:${page}`)
    await settle()
    const [stored, read] = await Promise.all([employee.collection('pages').get(page), employee.action<{ databases: Preview[] }>('databasePreviews', { page, linked: [db] })])
    expect(stored).toMatchObject({ bodyTruncated: true })
    expect(stored?.body).not.toContain(db)
    expect(read.databases.map((d) => d.id)).toEqual([db])
  })
})
