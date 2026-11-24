import { describe, expect, it } from 'vitest'
import { as } from './helpers'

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

describe('changing a property type', () => {
  it('turns text, email and phone into each other with their values, and refuses the rest', async () => {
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
    await expect(employee.action('changeProperty', { database: db, property: size.id, type: 'text' })).rejects.toMatchObject({ status: 409 })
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
