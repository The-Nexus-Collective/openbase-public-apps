import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, people, prepared, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; name: string; type: string; settings?: Record<string, unknown> }
type CellFile = { id: string; file: FileRef }
type Values = Record<string, unknown>
type Choices = { rows: { id: string; title: string; cells?: string[] }[] }

const employee = as('employee')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const upload = (name: string) => employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'cellFiles', field: 'file', name })

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const database = async (title: string) => (await employee.action<Made>('createDatabase', { parent: own, title })).id
const addRow = async (db: string, title: string, values: Values = {}) => (await employee.action<Made>('addRow', { database: db, title, values })).id
const rowValues = async (id: string) => (await employee.action<{ row: { values: Values; properties: Property[] } }>('row', { page: id })).row
const names = (v: unknown) => (v as CellFile[]).map((f) => f.file.name)

let linking: ReturnType<typeof linked> | undefined
const sharedLink = () => (linking ??= linked())

async function linked() {
  const [clients, deals] = await Promise.all([database('Clients'), database('Deals')])
  const [city, client, globex] = await Promise.all([
    employee.action<Property>('addProperty', { database: clients, name: 'City', type: 'text' }),
    employee.action<Property>('addProperty', { database: deals, name: 'Client', type: 'relation', relation: clients }),
    addRow(clients, 'Globex'),
  ])
  return { clients, deals, city, client, globex, acme: await addRow(clients, 'Acme', { [city.id]: 'Oslo' }) }
}

let filing: ReturnType<typeof filed> | undefined
const sharedFiles = () => (filing ??= filed('Visits', ['a.png', 'b.png', 'c.png']))

beforeAll(async () => {
  await Promise.all([sharedLink(), sharedFiles()])
})

async function filed(title: string, files: string[]) {
  const [db, ...uploaded] = await Promise.all([database(title), ...files.map(upload)])
  const [photos, row] = await Promise.all([employee.action<Property>('addProperty', { database: db, name: 'Photos', type: 'files' }), addRow(db, 'Gate')])
  let values: Values = {}
  for (const file of uploaded) values = await employee.action<Values>('attachCellFile', { row, property: photos.id, file })
  return { db, photos, row, files: values[photos.id] as CellFile[] }
}

describe('relations limited to one page and showing linked properties', () => {
  it('gives the chosen properties of the linked pages', async () => {
    const { deals, clients, acme, city, client } = await sharedLink()
    expect((await employee.action<Property>('setPropertySettings', { database: deals, property: client.id, settings: { shows: [city.id] } })).settings).toEqual({ shows: [city.id] })
    const found = await employee.action<Choices>('relationChoices', { database: clients, browse: false, ids: [acme], properties: [city.id] })
    expect(found.rows).toEqual([expect.objectContaining({ id: acme, title: 'Acme', cells: ['Oslo'] })])
  })

  it('refuses a second page once a relation takes one', async () => {
    const { deals, acme, globex, client } = await sharedLink()
    const [, deal] = await Promise.all([employee.action('setPropertySettings', { database: deals, property: client.id, settings: { limitOne: true } }), addRow(deals, 'Renewal')])
    await expect(employee.action('setCell', { row: deal, property: client.id, value: [acme, globex] })).rejects.toMatchObject({ status: 422 })
  })

  it('gives the first rows to pick for each relation with the view, only to someone who may change the database', async () => {
    const { deals, clients, acme, globex } = await sharedLink()
    await employee.action('sharePage', { id: deals, viewers: [people.colleague.id] })
    const [mine, theirs, plain] = await Promise.all([
      employee.action<{ relationChoices: Record<string, Choices> }>('queryView', { database: deals, choices: true }),
      as('colleague').action<{ relationChoices: Record<string, Choices> }>('queryView', { database: deals, choices: true }),
      employee.action<{ relationChoices: Record<string, Choices> }>('queryView', { database: deals }),
    ])
    expect(mine.relationChoices[clients]!.rows.map((r) => r.id).sort()).toEqual([acme, globex].sort())
    expect(theirs.relationChoices).toEqual({})
    expect(plain.relationChoices).toEqual({})
  })
})

describe('URL property', () => {
  it('keeps the setting to show the full address', async () => {
    const { db } = await sharedFiles()
    const site = await employee.action<Property>('addProperty', { database: db, name: 'Site', type: 'url' })
    expect((await employee.action<Property>('setPropertySettings', { database: db, property: site.id, settings: { fullUrl: true } })).settings).toEqual({ fullUrl: true })
  })
})

describe('files in their own order', () => {
  it('moves a file before another one', async () => {
    const { photos, files } = await sharedFiles()
    const moved = await employee.action<Values>('moveCellFile', { id: files[2]!.id, before: files[0]!.id })
    expect(names(moved[photos.id])).toEqual(['c.png', 'a.png', 'b.png'])
  })

  it('moves a file to the end', async () => {
    const { photos, files } = await sharedFiles()
    expect(names((await employee.action<Values>('moveCellFile', { id: files[0]!.id }))[photos.id])).toEqual(['c.png', 'b.png', 'a.png'])
  })

  it('duplicates a files property with its files', async () => {
    const { db, row, photos } = await sharedFiles()
    const made = await employee.action<{ property: Property; copying: boolean }>('duplicateProperty', { database: db, property: photos.id })
    expect(made).toMatchObject({ property: { type: 'files', name: 'Photos (1)' }, copying: false })
    expect(names((await rowValues(row)).values[made.property.id]).sort()).toEqual(['a.png', 'b.png', 'c.png'])
  })
})

describe('changing the type of people and relations', () => {
  const owners = prepared(async () => {
    const db = await database('Owners')
    const owner = await employee.action<Property>('addProperty', { database: db, name: 'Owner', type: 'person' })
    return { db, owner, row: await addRow(db, 'Budget', { [owner.id]: [people.colleague.id] }) }
  })

  it('turns a person property into the names it held', async () => {
    const { db, owner, row } = owners
    expect(await employee.action<Property>('changeProperty', { database: db, property: owner.id, type: 'text' })).toMatchObject({ type: 'text' })
    expect((await rowValues(row)).values[owner.id]).toBe(people.colleague.name)
  })

  it('turns a relation into a select of the linked titles', async () => {
    const { deals, acme, client } = await sharedLink()
    const deal = await addRow(deals, 'Upsell', { [client.id]: [acme] })
    const changed = await employee.action<Property & { options: { id: string; label: string }[] }>('changeProperty', { database: deals, property: client.id, type: 'select' })
    expect(changed.options.map((o) => o.label)).toEqual(['Acme'])
    expect((await rowValues(deal)).values[client.id]).toBe(changed.options[0]!.id)
  })
})

describe('gallery cards from a files property', () => {
  it('shows the pictures of the chosen files property on the cards', async () => {
    const { db, photos } = await sharedFiles()
    const view = await employee.action<{ id: string }>('createView', { database: db, name: 'Gallery', type: 'gallery' })
    const changed = await employee.action<{ display: Record<string, unknown> }>('updateView', { view: view.id, display: { cardPreview: 'cover', cardFiles: photos.id } })
    expect(changed.display).toMatchObject({ cardPreview: 'cover', cardFiles: photos.id })
    await expect(employee.action('updateView', { view: view.id, display: { cardFiles: 'nope' } })).rejects.toMatchObject({ status: 422 })
  })
})

describe('forms with a look, anonymous answers and access to the answer', () => {
  const colleague = as('colleague')

  let requests: Promise<{ db: string; id: string }> | undefined
  const requestForm = () => (requests ??= (async () => {
    const db = await database('Requests')
    const view = await employee.action<{ id: string; form?: { id: string } }>('createView', { database: db, name: 'Form', type: 'form' })
    return { db, id: (await employee.action<{ form: { id: string } }>('queryView', { database: db, view: view.id })).form.id }
  })())

  async function form(look: Record<string, unknown>) {
    const { db, id } = await requestForm()
    const saved = await employee.action<{ look: Record<string, unknown> }>('setForm', { form: id, audience: 'workspace', look })
    return { db, id, saved }
  }

  it('keeps the icon and the texts of the submit button and the screen after it', async () => {
    const { saved } = await form({ icon: '📝', submitLabel: 'Send it', doneText: 'Thanks!', access: 'none' })
    expect(saved.look).toEqual({ icon: '📝', submitLabel: 'Send it', doneText: 'Thanks!' })
  })

  it('makes a nameless row from an anonymous answer of someone who may add rows', async () => {
    const { db, id } = await form({ anonymous: true })
    expect(await employee.action('submitForm', { form: id, answers: { title: 'Quiet idea' } })).toEqual({ id: null, sent: true })
    await settle()
    const cell = (await employee.collection('cells').list({ where: { database: db } })).find((c) => c.title === 'Quiet idea')
    expect(cell).toMatchObject({ title: 'Quiet idea' })
    expect(cell!.createdBy).not.toBe(people.employee.id)
    expect(cell!.editedBy ?? null).toBeNull()
  })

  it('lets a member read the page their answer made', async () => {
    const { db, id } = await form({ access: 'view' })
    await colleague.action('submitForm', { form: id, answers: { title: 'Laptop' } })
    await settle()
    const cell = (await employee.collection('cells').list({ where: { database: db } })).find((c) => c.title === 'Laptop')
    expect((await colleague.action<{ page: { title: string } }>('pageView', { id: cell!.page })).page).toMatchObject({ title: 'Laptop' })
  })
})

describe('buttons with formulas and mentions', () => {
  let pricing: ReturnType<typeof priced> | undefined
  const sharedPriced = () => (pricing ??= priced())
  beforeAll(async () => {
    await sharedPriced()
  })

  async function priced() {
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Orders', setup: { properties: [{ name: 'Price', type: 'number' }, { name: 'Note', type: 'text' }], views: [] } })).id
    const props = (await employee.action<{ properties: Property[] }>('queryView', { database: db })).properties
    const [price, note] = ['Price', 'Note'].map((n) => props.find((p) => p.name === n)!)
    const row = await addRow(db, 'Lamp', { [price!.id]: 20 })
    return { db, price: price!, note: note!, row }
  }

  it('fills a value from a formula variable of the pressed page', async () => {
    const { db, price, note, row } = await sharedPriced()
    const button = { variables: [{ name: 'double', kind: 'formula', formula: 'prop("Price") * 2' }], steps: [{ kind: 'editRows', database: db, filters: [{ property: price.id, op: 'is', value: 20 }], values: [{ property: note.id, mode: 'set', value: 'Twice {{double}}' }] }] }
    const press = await employee.action<Property>('addProperty', { database: db, name: 'Double', type: 'button', button })
    expect(await employee.action('pressButton', { row, property: press.id })).toMatchObject({ edited: 1 })
    expect((await rowValues(row)).values[note.id]).toBe('Twice 40')
  })

  it('sets a value with a formula in a step', async () => {
    const { db, price, row } = await sharedPriced()
    const button = { steps: [{ kind: 'addRow', database: db, title: 'Copy', values: [{ property: price.id, mode: 'formula', value: 'prop("Price") + 1' }] }] }
    const press = await employee.action<Property>('addProperty', { database: db, name: 'Next', type: 'button', button })
    const { added } = await employee.action<{ added: string[] }>('pressButton', { row, property: press.id })
    expect((await rowValues(added[0]!)).values[price.id]).toBe(21)
  })

  it('notifies the people a message mentions', async () => {
    const { db, row } = await sharedPriced()
    const button = { steps: [{ kind: 'notify', people: [], property: null, message: `Look @[Colleague](person:${people.colleague.id})` }] }
    const press = await employee.action<Property>('addProperty', { database: db, name: 'Ping', type: 'button', button })
    expect(await employee.action('pressButton', { row, property: press.id })).toMatchObject({ notified: 1 })
  })
})

describe('properties in the order of the row page', () => {
  it('moves a property before another one', async () => {
    const { db } = await sharedFiles()
    const [a, b] = await Promise.all([employee.action<Property>('addProperty', { database: db, name: 'A', type: 'text' }), employee.action<Property>('addProperty', { database: db, name: 'B', type: 'number' })])
    const moved = await employee.action<{ order: string[] }>('moveProperty', { database: db, property: b.id, before: a.id })
    expect(moved.order.indexOf(b.id)).toBeLessThan(moved.order.indexOf(a.id))
  })
})
