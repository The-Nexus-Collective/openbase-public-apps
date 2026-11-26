import { describe, expect, it } from 'vitest'
import { as, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; slot: string }
type Row = { id: string; values: Record<string, unknown> }

const employee = as('employee')

describe('email and phone properties', () => {
  it('keep an email address and a phone number, refuse other text, and filter like text', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Suppliers' })).id
    const email = await employee.action<Property>('addProperty', { database: db, name: 'Email', type: 'email' })
    const phone = await employee.action<Property>('addProperty', { database: db, name: 'Phone', type: 'phone' })
    expect(email.slot).toMatch(/^text\d+$/)
    expect(phone.slot).toMatch(/^text\d+$/)
    expect(phone.slot).not.toBe(email.slot)

    const row = (await employee.action<Made>('addRow', { database: db, title: 'Harbour Bakery' })).id
    await employee.action('setCell', { row, property: email.id, value: ' orders@harbour.example ' })
    await employee.action('setCell', { row, property: phone.id, value: '+47 22 33 44 55' })
    await expect(employee.action('setCell', { row, property: email.id, value: 'not an address' })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row, property: phone.id, value: 'call me' })).rejects.toMatchObject({ status: 422 })

    const [found] = (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows
    expect(found!.values[email.id]).toBe('orders@harbour.example')
    expect(found!.values[phone.id]).toBe('+47 22 33 44 55')

    const [view] = (await employee.action<{ views: { id: string }[] }>('queryView', { database: db })).views
    await employee.action('updateView', { view: view!.id, filters: [{ property: email.id, op: 'contains', value: 'harbour' }] })
    expect((await employee.action<{ rows: Row[] }>('queryView', { database: db, view: view!.id })).rows.map((r) => r.id)).toEqual([row])
  })
})

describe('place properties', () => {
  it('keep an address with optional coordinates in a text slot, refuse coordinates off the globe, and filter like text', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Shops' })).id
    const place = await employee.action<Property>('addProperty', { database: db, name: 'Place', type: 'place' })
    expect(place.slot).toMatch(/^text\d+$/)

    const row = (await employee.action<Made>('addRow', { database: db, title: 'Harbour Bakery' })).id
    const other = (await employee.action<Made>('addRow', { database: db, title: 'Market stall' })).id
    await employee.action('setCell', { row, property: place.id, value: { address: 'Karl Johans gate 1, Oslo', lat: 59.9139, lng: 10.7522 } })
    await employee.action('setCell', { row: other, property: place.id, value: 'Rynek 1, Kraków' })
    await expect(employee.action('setCell', { row: other, property: place.id, value: 'Pole (95, 10)' })).rejects.toMatchObject({ status: 422 })

    const rows = (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows
    expect(rows.find((r) => r.id === row)!.values[place.id]).toBe('Karl Johans gate 1, Oslo (59.91390, 10.75220)')
    expect(rows.find((r) => r.id === other)!.values[place.id]).toBe('Rynek 1, Kraków')

    const [view] = (await employee.action<{ views: { id: string }[] }>('queryView', { database: db })).views
    await employee.action('updateView', { view: view!.id, filters: [{ property: place.id, op: 'contains', value: 'Oslo' }] })
    expect((await employee.action<{ rows: Row[] }>('queryView', { database: db, view: view!.id })).rows.map((r) => r.id)).toEqual([row])
  })
})

describe('changing a property type', () => {
  it('turns text, email and phone into each other with their values, and refuses types that do not convert', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Contacts' })).id
    const contact = await employee.action<Property>('addProperty', { database: db, name: 'Contact', type: 'text' })
    const size = await employee.action<Property>('addProperty', { database: db, name: 'Size', type: 'number' })
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Harbour Bakery' })).id
    await employee.action('setCell', { row, property: contact.id, value: 'orders@harbour.example' })

    const asEmail = await employee.action<Property>('changeProperty', { database: db, property: contact.id, type: 'email' })
    expect(asEmail).toMatchObject({ type: 'email', slot: contact.slot })
    const [found] = (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows
    expect(found!.values[contact.id]).toBe('orders@harbour.example')
    await expect(employee.action('setCell', { row, property: contact.id, value: 'no address' })).rejects.toMatchObject({ status: 422 })

    expect(await employee.action<Property>('changeProperty', { database: db, property: contact.id, type: 'phone' })).toMatchObject({ type: 'phone' })
    await expect(employee.action('changeProperty', { database: db, property: size.id, type: 'person' })).rejects.toThrow()
  })
})

describe('a new database', () => {
  it('starts with a Tags multi-select when asked, as in Notion, and bare otherwise', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const tagged = (await employee.action<Made>('createDatabase', { parent: own, title: 'Reading list', tags: 'Tags' })).id
    const bare = (await employee.action<Made>('createDatabase', { parent: own, title: 'Plain list' })).id
    const props = async (db: string) => (await employee.action<{ properties: Property[] }>('queryView', { database: db })).properties
    expect((await props(tagged)).map((p) => [p.type, (p as Property & { name: string }).name])).toEqual([['multi', 'Tags']])
    expect(await props(bare)).toEqual([])
  })
})

describe('changing a property into another kind of type', () => {
  it('moves every value into the new type in steps, refuses edits meanwhile, and makes options from the text', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Inventory' })).id
    const count = await employee.action<Property>('addProperty', { database: db, name: 'Count', type: 'text' })
    const kind = await employee.action<Property>('addProperty', { database: db, name: 'Kind', type: 'text' })
    const rows = await Promise.all(Array.from({ length: 20 }, async (_, i) => (await employee.action<Made>('addRow', { database: db, title: `Item ${i}`, values: { [count.id]: i === 3 ? 'several' : String(i), [kind.id]: i % 2 ? 'Tool' : 'Part' } })).id))

    const [view] = (await employee.action<{ views: { id: string }[] }>('queryView', { database: db })).views
    await employee.action('updateView', { view: view!.id, filters: [{ property: count.id, op: 'contains', value: '1' }] })
    const pending = await employee.action<Property>('changeProperty', { database: db, property: count.id, type: 'number' })
    expect(pending.type).toBe('text')
    await expect(employee.action('setCell', { row: rows[0], property: count.id, value: '7' })).rejects.toMatchObject({ status: 409 })
    await settle()

    const values = async () => (await employee.action<{ rows: Row[]; properties: (Property & { options?: { label: string }[] })[] }>('queryView', { database: db }))
    const after = await values()
    const counted = after.properties.find((p) => p.id === count.id)!
    expect(counted.type).toBe('number')
    expect(counted.slot).toMatch(/^number\d+$/)
    const byTitle = new Map(after.rows.map((r) => [r.id, r.values[count.id]]))
    expect(byTitle.get(rows[5]!)).toBe(5)
    expect(byTitle.get(rows[3]!)).toBeNull()
    await employee.action('setCell', { row: rows[0], property: count.id, value: 7 })
    expect((await employee.action<{ rows: Row[] }>('queryView', { database: db, view: view!.id })).rows).toHaveLength(20)

    await employee.action('changeProperty', { database: db, property: kind.id, type: 'select' })
    await settle()
    const kinds = (await values()).properties.find((p) => p.id === kind.id)!
    expect(kinds.type).toBe('select')
    expect(kinds.options!.map((o) => o.label).sort()).toEqual(['Part', 'Tool'])

    await employee.action('changeProperty', { database: db, property: kind.id, type: 'multi' })
    await expect(employee.action('changeProperty', { database: db, property: kind.id, options: [] })).rejects.toMatchObject({ status: 409 })
    await settle()
    const multi = (await values()).properties.find((p) => p.id === kind.id)!
    expect(multi.type).toBe('multi')
    expect(multi.options!.map((o) => o.label).sort()).toEqual(['Part', 'Tool'])
  }, 300_000)
})
