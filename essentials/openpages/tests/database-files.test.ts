import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, people, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; slot: string; prefix?: string }
type CellFile = { id: string; file: FileRef }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { rows: Row[]; views: { id: string }[]; properties: Property[] }
type Values = Record<string, CellFile[]>

const employee = as('employee')
const colleague = as('colleague')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const upload = (by: ReturnType<typeof as>, name: string) => by.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'cellFiles', field: 'file', name })

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function database(title: string): Promise<string> {
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

const ids = (q: Queried) => q.rows.map((r) => r.title)

describe('files and media', () => {
  async function siteVisits(names: string[]) {
    const [db, ...files] = await Promise.all([database('Site visits'), ...names.map((name) => upload(employee, name))])
    const [photos, north] = await Promise.all([
      employee.action<Property>('addProperty', { database: db, name: 'Photos', type: 'files' }),
      employee.action<Made>('addRow', { database: db, title: 'North gate' }).then((m) => m.id),
      employee.action<Made>('addRow', { database: db, title: 'South gate' }),
    ])
    const attached: Values[] = []
    for (const file of files) attached.push(await employee.action<Values>('attachCellFile', { row: north, property: photos.id, file }))
    return { db, photos, north, attached }
  }

  it('attaches files to a row and shows them in every read', async () => {
    const { photos, north, attached } = await siteVisits(['gate.png', 'fence.png'])
    expect(photos).toMatchObject({ type: 'files', slot: '' })
    expect(attached[0]![photos.id]!.map((f) => f.file.name)).toEqual(['gate.png'])
    const [read, downloaded] = await Promise.all([
      employee.action<{ row: { values: Values; writable: boolean } }>('row', { page: north }),
      employee.files.download(attached[1]![photos.id]![0]!.file.id),
      expect(employee.action('setCell', { row: north, property: photos.id, value: null })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(read.row.writable).toBe(true)
    expect(read.row.values[photos.id]!.map((f) => f.file.name)).toEqual(['gate.png', 'fence.png'])
    expect(read.row.values[photos.id]![0]!.file.id).toBe(attached[1]![photos.id]![0]!.file.id)
    expect(downloaded.size).toBe(PIXEL.length)
  })

  it('filters rows by their files, and refuses to sort by them', async () => {
    const { db, photos } = await siteVisits(['gate.png'])
    const viewed = async (op: string) => {
      const view = await employee.action<Made>('createView', { database: db, name: op, type: 'table', filters: [{ property: photos.id, op }] })
      return { view: view.id, titles: ids(await employee.action<Queried>('queryView', { database: db, view: view.id })) }
    }
    const [filled, empty] = await Promise.all([viewed('filled'), viewed('empty')])
    expect(filled.titles).toEqual(['North gate'])
    expect(empty.titles).toEqual(['South gate'])
    await expect(employee.action('updateView', { view: filled.view, sorts: [{ property: photos.id, direction: 'asc' }] })).rejects.toMatchObject({ status: 422 })
  })

  it('keeps people who may not change the row from attaching or taking off its files', async () => {
    const [{ photos, north, attached }, mine] = await Promise.all([siteVisits(['gate.png']), upload(colleague, 'mine.png')])
    await Promise.all([
      expect(colleague.action('attachCellFile', { row: north, property: photos.id, file: mine })).rejects.toThrow(),
      expect(colleague.action('removeCellFile', { id: attached[0]![photos.id]![0]!.id })).rejects.toThrow(),
    ])
  })

  it('takes a file off a row', async () => {
    const { photos, attached } = await siteVisits(['gate.png', 'fence.png'])
    const left = await employee.action<Values>('removeCellFile', { id: attached[1]![photos.id]![0]!.id })
    expect(left[photos.id]!.map((f) => f.file.name)).toEqual(['fence.png'])
  })

  it('takes the files away with their property', async () => {
    const { db, photos } = await siteVisits(['gate.png'])
    await employee.action('deleteProperty', { database: db, property: photos.id })
    await settle()
    expect(await employee.collection('cellFiles').list({ where: { database: db }, limit: 5 })).toEqual([])
  })

  it('shares the files of a row with whoever may read it', async () => {
    const [db, file] = await Promise.all([database('Receipts'), upload(employee, 'taxi.png')])
    const [scans, row] = await Promise.all([
      employee.action<Property>('addProperty', { database: db, name: 'Scans', type: 'files' }),
      employee.action<Made>('addRow', { database: db, title: 'Taxi' }).then((m) => m.id),
    ])
    await Promise.all([employee.action('attachCellFile', { row, property: scans.id, file }), employee.action('sharePage', { id: db, viewers: [people.colleague.id] })])
    const seen = await colleague.action<{ row: { values: Values; writable: boolean } }>('row', { page: row })
    expect(seen.row.writable).toBe(false)
    expect(seen.row.values[scans.id]!.map((f) => f.file.name)).toEqual(['taxi.png'])
    expect((await colleague.files.download(seen.row.values[scans.id]![0]!.file.id)).size).toBe(PIXEL.length)
  })
})

describe('unique ID', () => {
  async function numbered() {
    const db = await database('Tasks')
    const first = (await employee.action<Made>('addRow', { database: db, title: 'Task 1' })).id
    const id = await employee.action<Property>('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'TASK' })
    return { db, first, id }
  }
  const nine = (db: string) => Promise.all(Array.from({ length: 9 }, (_, i) => employee.action('addRow', { database: db, title: `Task ${i + 2}` })))

  it('numbers every row once, also when rows are made at the same time', async () => {
    const { db, first, id } = await numbered()
    expect(id).toMatchObject({ type: 'uniqueId', prefix: 'TASK' })
    await Promise.all([
      nine(db),
      expect(employee.action('addProperty', { database: db, name: 'Other ID', type: 'uniqueId' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('addProperty', { database: db, name: 'Bad', type: 'uniqueId', prefix: 'TA SK' })).rejects.toMatchObject({ status: 422 }),
    ])
    const [{ rows: all }] = await Promise.all([
      employee.action<Queried>('queryView', { database: db }),
      expect(employee.action('setCell', { row: first, property: id.id, value: 5 })).rejects.toMatchObject({ status: 422 }),
    ])
    const numbers = all.map((r) => r.values[id.id] as number).sort((a, b) => a - b)
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(all.find((r) => r.id === first)!.values[id.id]).toBe(1)
  })

  it('never gives a number twice', async () => {
    const db = await database('Tasks')
    const id = await employee.action<Property>('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'TASK' })
    const first = (await employee.action<Made>('addRow', { database: db, title: 'Task 1' })).id
    await employee.action('archivePage', { id: first })
    const next = (await employee.action<Made>('addRow', { database: db, title: 'Task 2' })).id
    expect((await employee.action<{ row: { values: Record<string, number> } }>('row', { page: next })).row.values[id.id]).toBe(2)
  })

  it('filters, sorts and finds rows by their number, with or without the prefix', async () => {
    const saved = await employee.files.save(new Blob(['Name\nPrinter\nLogin\nLaptop\nMonitor\nBadge\n']), { folder: null, name: 'Tickets.csv' })
    const db = (await employee.action<Made>('importCsv', { parent: own, file: saved.id })).id
    const id = await employee.action<Property>('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'DESK' })
    const viewed = async (body: Record<string, unknown>) => {
      const view = await employee.action<Made>('createView', { database: db, name: 'Numbers', type: 'table', ...body })
      return ids(await employee.action<Queried>('queryView', { database: db, view: view.id }))
    }
    const search = async (term: string) => ids(await employee.action<Queried>('queryView', { database: db, search: term }))

    const [above, second, three, four, badge] = await Promise.all([
      viewed({ filters: [{ property: id.id, op: 'gt', value: 3 }], sorts: [{ property: id.id, direction: 'desc' }] }),
      viewed({ filters: [{ property: id.id, op: 'is', value: 2 }] }),
      search('DESK-3'),
      search('desk4'),
      search('Badge'),
    ])
    expect(above).toEqual(['Badge', 'Monitor'])
    expect(second).toEqual(['Login'])
    expect(three).toEqual(['Laptop'])
    expect(four).toEqual(['Monitor'])
    expect(badge).toEqual(['Badge'])

    const renamed = await employee.action<Property>('changeProperty', { database: db, property: id.id, prefix: 'HELP' })
    expect(renamed.prefix).toBe('HELP')
    const [help] = await Promise.all([
      search('HELP-1'),
      expect(employee.action('changeProperty', { database: db, property: id.id, type: 'text' })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(help).toEqual(['Printer'])
  })
})
