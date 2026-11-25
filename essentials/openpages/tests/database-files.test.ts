import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, people, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; slot: string; prefix?: string }
type CellFile = { id: string; file: FileRef }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { rows: Row[]; views: { id: string }[]; properties: Property[] }

const employee = as('employee')
const colleague = as('colleague')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const upload = (by: ReturnType<typeof as>, name: string) => by.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'cellFiles', field: 'file', name })

async function database(title: string): Promise<string> {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

const ids = (q: Queried) => q.rows.map((r) => r.title)

describe('files and media', () => {
  it('attaches files to a row, shows them in every read, filters by them, and takes them off again', async () => {
    const db = await database('Site visits')
    const photos = await employee.action<Property>('addProperty', { database: db, name: 'Photos', type: 'files' })
    expect(photos).toMatchObject({ type: 'files', slot: '' })
    const north = (await employee.action<Made>('addRow', { database: db, title: 'North gate' })).id
    await employee.action<Made>('addRow', { database: db, title: 'South gate' })

    const values = await employee.action<Record<string, CellFile[]>>('attachCellFile', { row: north, property: photos.id, file: await upload(employee, 'gate.png') })
    expect(values[photos.id]!.map((f) => f.file.name)).toEqual(['gate.png'])
    await employee.action('attachCellFile', { row: north, property: photos.id, file: await upload(employee, 'fence.png') })
    await expect(employee.action('setCell', { row: north, property: photos.id, value: null })).rejects.toMatchObject({ status: 422 })

    const read = await employee.action<{ row: { values: Record<string, CellFile[]>; writable: boolean } }>('row', { page: north })
    expect(read.row.writable).toBe(true)
    expect(read.row.values[photos.id]!.map((f) => f.file.name)).toEqual(['gate.png', 'fence.png'])
    expect((await employee.files.download(read.row.values[photos.id]![0]!.file.id)).size).toBe(PIXEL.length)

    const [view] = (await employee.action<Queried>('queryView', { database: db })).views
    await employee.action('updateView', { view: view!.id, filters: [{ property: photos.id, op: 'filled' }] })
    expect(ids(await employee.action<Queried>('queryView', { database: db, view: view!.id }))).toEqual(['North gate'])
    await employee.action('updateView', { view: view!.id, filters: [{ property: photos.id, op: 'empty' }] })
    expect(ids(await employee.action<Queried>('queryView', { database: db, view: view!.id }))).toEqual(['South gate'])
    await expect(employee.action('updateView', { view: view!.id, sorts: [{ property: photos.id, direction: 'asc' }] })).rejects.toMatchObject({ status: 422 })

    await expect(colleague.action('attachCellFile', { row: north, property: photos.id, file: await upload(colleague, 'mine.png') })).rejects.toThrow()
    await expect(colleague.action('removeCellFile', { id: read.row.values[photos.id]![0]!.id })).rejects.toThrow()

    const left = await employee.action<Record<string, CellFile[]>>('removeCellFile', { id: read.row.values[photos.id]![0]!.id })
    expect(left[photos.id]!.map((f) => f.file.name)).toEqual(['fence.png'])

    await employee.action('deleteProperty', { database: db, property: photos.id })
    await settle()
    expect(await employee.collection('cellFiles').list({ where: { database: db }, limit: 5 })).toEqual([])
  })

  it('shares the files of a row with whoever may read it', async () => {
    const db = await database('Receipts')
    const scans = await employee.action<Property>('addProperty', { database: db, name: 'Scans', type: 'files' })
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Taxi' })).id
    await employee.action('attachCellFile', { row, property: scans.id, file: await upload(employee, 'taxi.png') })
    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    const seen = await colleague.action<{ row: { values: Record<string, CellFile[]>; writable: boolean } }>('row', { page: row })
    expect(seen.row.writable).toBe(false)
    expect(seen.row.values[scans.id]!.map((f) => f.file.name)).toEqual(['taxi.png'])
    expect((await colleague.files.download(seen.row.values[scans.id]![0]!.file.id)).size).toBe(PIXEL.length)
  })
})

describe('unique ID', () => {
  it('numbers every row once, also when rows are made at the same time, and never gives a number twice', async () => {
    const db = await database('Tasks')
    const first = (await employee.action<Made>('addRow', { database: db, title: 'Task 1' })).id
    const id = await employee.action<Property>('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'TASK' })
    expect(id).toMatchObject({ type: 'uniqueId', prefix: 'TASK' })
    await expect(employee.action('addProperty', { database: db, name: 'Other ID', type: 'uniqueId' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('addProperty', { database: db, name: 'Bad', type: 'uniqueId', prefix: 'TA SK' })).rejects.toMatchObject({ status: 422 })

    await Promise.all(Array.from({ length: 9 }, (_, i) => employee.action('addRow', { database: db, title: `Task ${i + 2}` })))
    const all = (await employee.action<Queried>('queryView', { database: db })).rows
    const numbers = all.map((r) => r.values[id.id] as number).sort((a, b) => a - b)
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(all.find((r) => r.id === first)!.values[id.id]).toBe(1)
    await expect(employee.action('setCell', { row: first, property: id.id, value: 5 })).rejects.toMatchObject({ status: 422 })

    await employee.action('archivePage', { id: first })
    await settle()
    const next = (await employee.action<Made>('addRow', { database: db, title: 'Task 11' })).id
    expect((await employee.action<{ row: { values: Record<string, number> } }>('row', { page: next })).row.values[id.id]).toBe(11)
  })

  it('filters, sorts and finds rows by their number, with or without the prefix', async () => {
    const db = await database('Tickets')
    const id = await employee.action<Property>('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'DESK' })
    for (const title of ['Printer', 'Login', 'Laptop', 'Monitor', 'Badge']) await employee.action('addRow', { database: db, title })
    const [view] = (await employee.action<Queried>('queryView', { database: db })).views

    await employee.action('updateView', { view: view!.id, filters: [{ property: id.id, op: 'gt', value: 3 }], sorts: [{ property: id.id, direction: 'desc' }] })
    expect(ids(await employee.action<Queried>('queryView', { database: db, view: view!.id }))).toEqual(['Badge', 'Monitor'])
    await employee.action('updateView', { view: view!.id, filters: [{ property: id.id, op: 'is', value: 2 }] })
    expect(ids(await employee.action<Queried>('queryView', { database: db, view: view!.id }))).toEqual(['Login'])
    await employee.action('updateView', { view: view!.id, filters: [], sorts: [] })

    expect(ids(await employee.action<Queried>('queryView', { database: db, search: 'DESK-3' }))).toEqual(['Laptop'])
    expect(ids(await employee.action<Queried>('queryView', { database: db, search: 'desk4' }))).toEqual(['Monitor'])
    expect(ids(await employee.action<Queried>('queryView', { database: db, search: 'Badge' }))).toEqual(['Badge'])

    const renamed = await employee.action<Property>('changeProperty', { database: db, property: id.id, prefix: 'HELP' })
    expect(renamed.prefix).toBe('HELP')
    expect(ids(await employee.action<Queried>('queryView', { database: db, search: 'HELP-1' }))).toEqual(['Printer'])
    await expect(employee.action('changeProperty', { database: db, property: id.id, type: 'text' })).rejects.toMatchObject({ status: 409 })
  })
})
