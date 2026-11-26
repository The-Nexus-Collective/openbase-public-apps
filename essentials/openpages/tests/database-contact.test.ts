import { beforeAll, describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; slot: string }
type Row = { id: string; values: Record<string, unknown> }

const employee = as('employee')

let own = ''

beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const created = (title: string) => employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title })

describe('email and phone properties', () => {
  it('keep an email address and a phone number, refuse other text, and filter like text', async () => {
    const { id: db, view } = await created('Suppliers')
    const [[email, phone], row] = await Promise.all([
      (async () => {
        const email = await employee.action<Property>('addProperty', { database: db, name: 'Email', type: 'email' })
        return [email, await employee.action<Property>('addProperty', { database: db, name: 'Phone', type: 'phone' })] as const
      })(),
      employee.action<Made>('addRow', { database: db, title: 'Harbour Bakery' }).then((r) => r.id),
    ])
    expect(email.slot).toMatch(/^text\d+$/)
    expect(phone.slot).toMatch(/^text\d+$/)
    expect(phone.slot).not.toBe(email.slot)

    await Promise.all([
      employee.action('setCell', { row, property: email.id, value: ' orders@harbour.example ' }),
      employee.action('setCell', { row, property: phone.id, value: '+47 22 33 44 55' }),
      employee.action('updateView', { view, filters: [{ property: email.id, op: 'contains', value: 'harbour' }] }),
      expect(employee.action('setCell', { row, property: email.id, value: 'not an address' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row, property: phone.id, value: 'call me' })).rejects.toMatchObject({ status: 422 }),
    ])

    const rows = (await employee.action<{ rows: Row[] }>('queryView', { database: db, view })).rows
    expect(rows.map((r) => r.id)).toEqual([row])
    expect(rows[0]!.values[email.id]).toBe('orders@harbour.example')
    expect(rows[0]!.values[phone.id]).toBe('+47 22 33 44 55')
  })
})

describe('place properties', () => {
  it('keep an address with optional coordinates in a text slot, refuse coordinates off the globe, and filter like text', async () => {
    const { id: db, view } = await created('Shops')
    const [place, row, other] = await Promise.all([
      employee.action<Property>('addProperty', { database: db, name: 'Place', type: 'place' }),
      employee.action<Made>('addRow', { database: db, title: 'Harbour Bakery' }).then((r) => r.id),
      employee.action<Made>('addRow', { database: db, title: 'Market stall' }).then((r) => r.id),
    ])
    expect(place.slot).toMatch(/^text\d+$/)

    await Promise.all([
      employee.action('setCell', { row, property: place.id, value: { address: 'Karl Johans gate 1, Oslo', lat: 59.9139, lng: 10.7522 } }),
      employee.action('setCell', { row: other, property: place.id, value: 'Rynek 1, Kraków' }),
    ])
    await expect(employee.action('setCell', { row: other, property: place.id, value: 'Pole (95, 10)' })).rejects.toMatchObject({ status: 422 })

    const rows = (await employee.action<{ rows: Row[] }>('queryView', { database: db })).rows
    expect(rows.find((r) => r.id === row)!.values[place.id]).toBe('Karl Johans gate 1, Oslo (59.91390, 10.75220)')
    expect(rows.find((r) => r.id === other)!.values[place.id]).toBe('Rynek 1, Kraków')

    await employee.action('updateView', { view, filters: [{ property: place.id, op: 'contains', value: 'Oslo' }] })
    expect((await employee.action<{ rows: Row[] }>('queryView', { database: db, view })).rows.map((r) => r.id)).toEqual([row])
  })
})

describe('changing a property type', () => {
  it('turns text into an email address with its values, and then refuses text that is no address', async () => {
    const db = (await created('Contacts')).id
    const contact = await employee.action<Property>('addProperty', { database: db, name: 'Contact', type: 'text' })
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Harbour Bakery', values: { [contact.id]: 'orders@harbour.example' } })).id

    const asEmail = await employee.action<Property>('changeProperty', { database: db, property: contact.id, type: 'email' })
    expect(asEmail).toMatchObject({ type: 'email', slot: contact.slot })
    const [queried] = await Promise.all([
      employee.action<{ rows: Row[] }>('queryView', { database: db }),
      expect(employee.action('setCell', { row, property: contact.id, value: 'no address' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(queried.rows[0]!.values[contact.id]).toBe('orders@harbour.example')
  })

  it('turns an email into a phone, and refuses types that do not convert', async () => {
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Contacts', setup: { properties: [{ name: 'Contact', type: 'email' }, { name: 'Size', type: 'number' }], views: [] } })).id
    const { properties } = await employee.action<{ properties: (Property & { name: string })[] }>('queryView', { database: db })
    const [contact, size] = ['Contact', 'Size'].map((name) => properties.find((p) => p.name === name)!)
    await Promise.all([
      expect(employee.action<Property>('changeProperty', { database: db, property: contact!.id, type: 'phone' })).resolves.toMatchObject({ type: 'phone' }),
      expect(employee.action('changeProperty', { database: db, property: size!.id, type: 'person' })).rejects.toThrow(),
    ])
  })
})

describe('a new database', () => {
  it('starts with a Tags multi-select when asked, as in Notion, and bare otherwise', async () => {
    const props = async (made: Promise<Made>) => (await employee.action<{ properties: Property[] }>('queryView', { database: (await made).id })).properties
    const [tagged, bare] = await Promise.all([props(employee.action<Made>('createDatabase', { parent: own, title: 'Reading list', tags: 'Tags' })), props(created('Plain list'))])
    expect(tagged.map((p) => [p.type, (p as Property & { name: string }).name])).toEqual([['multi', 'Tags']])
    expect(bare).toEqual([])
  })
})
