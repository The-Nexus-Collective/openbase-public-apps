import { describe, expect, it } from 'vitest'
import { as, client, people, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; options?: { id: string; label: string }[]; button?: Record<string, unknown> }
type Row = { id: string; title: string; values: Record<string, unknown> }
type Queried = { rows: Row[]; views: { id: string }[] }
type Pressed = { values: Record<string, unknown>; url: string | null; page: string | null }
type Verified = { by: string; at: string; until: string | null; expired: boolean } | null

const employee = as('employee')
const colleague = as('colleague')
const DAY = 86_400_000

async function database(title: string): Promise<{ db: string; own: string }> {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return { db: (await employee.action<Made>('createDatabase', { parent: own, title })).id, own }
}

const titles = (q: Queried) => q.rows.map((r) => r.title).sort()

describe('button properties', () => {
  it('set values on the row they are pressed on and say what to open', async () => {
    const { db, own } = await database('Requests')
    const status = await employee.action<Property>('addProperty', { database: db, name: 'Status', type: 'status' })
    const owner = await employee.action<Property>('addProperty', { database: db, name: 'Owner', type: 'person' })
    const closed = await employee.action<Property>('addProperty', { database: db, name: 'Closed on', type: 'date' })
    const done = await employee.action<Property>('addProperty', { database: db, name: 'Done', type: 'checkbox' })
    const finished = status.options!.find((o) => o.label === 'Done')!.id
    const guide = (await employee.action<Made>('createPage', { parent: own, title: 'How we close requests' })).id

    const close = await employee.action<Property>('addProperty', { database: db, name: 'Close', type: 'button', button: { set: { [status.id]: finished, [owner.id]: '@me', [closed.id]: '@today', [done.id]: true }, page: guide } })
    expect(close.button).toMatchObject({ page: guide })
    const help = await employee.action<Property>('addProperty', { database: db, name: 'Help', type: 'button', button: { url: 'https://example.com/help' } })

    const row = (await employee.action<Made>('addRow', { database: db, title: 'New laptop' })).id
    const pressed = await employee.action<Pressed>('pressButton', { row, property: close.id, today: '2026-11-25' })
    expect(pressed.page).toBe(guide)
    expect(pressed.url).toBeNull()
    expect(pressed.values[status.id]).toBe(finished)
    expect(pressed.values[owner.id]).toEqual([people.employee.id])
    expect(pressed.values[closed.id]).toEqual({ start: '2026-11-25', end: null })
    expect(pressed.values[done.id]).toBe(true)
    expect(pressed.values[close.id]).toBeNull()

    const opened = await employee.action<Pressed>('pressButton', { row, property: help.id })
    expect(opened).toMatchObject({ url: 'https://example.com/help', page: null })

    const changed = await employee.action<Property>('changeProperty', { database: db, property: help.id, button: { url: 'https://example.com/faq' } })
    expect(changed.button).toEqual({ url: 'https://example.com/faq' })
    await expect(employee.action('changeProperty', { database: db, property: done.id, button: { url: 'https://example.com' } })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row, property: close.id, value: 'x' })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('pressButton', { row, property: done.id })).rejects.toMatchObject({ status: 422 })

    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('pressButton', { row, property: close.id })).rejects.toMatchObject({ status: 403 })
    expect(await colleague.action<Pressed>('pressButton', { row, property: help.id })).toMatchObject({ url: 'https://example.com/faq' })
  })

  it('refuse what a button cannot do', async () => {
    const { db } = await database('Orders')
    const total = await employee.action<Property>('addProperty', { database: db, name: 'Total', type: 'number' })
    const doubled = await employee.action<Property>('addProperty', { database: db, name: 'Doubled', type: 'formula', formula: 'prop("Total") * 2' })
    const bad = (button: unknown) => expect(employee.action('addProperty', { database: db, name: 'Go', type: 'button', button })).rejects.toMatchObject({ status: 422 })
    await bad({})
    await bad({ url: 'ftp://example.com' })
    await bad({ set: { [doubled.id]: 4 } })
    await bad({ set: { [total.id]: 'many' } })
    await bad({ url: 'https://example.com', page: db })
    const button = await employee.action<Property>('addProperty', { database: db, name: 'Reset', type: 'button', button: { set: { [total.id]: 0 } } })
    const [view] = (await employee.action<Queried>('queryView', { database: db })).views
    await expect(employee.action('updateView', { view: view!.id, filters: [{ property: button.id, op: 'filled' }] })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('updateView', { view: view!.id, sorts: [{ property: button.id, direction: 'asc' }] })).rejects.toMatchObject({ status: 422 })
  })
})

describe('verification', () => {
  async function verifiable(title: string) {
    const { db } = await database(title)
    const check = await employee.action<Property>('addProperty', { database: db, name: 'Verified', type: 'verification' })
    const policy = (await employee.action<Made>('addRow', { database: db, title: 'Travel policy' })).id
    await employee.action<Made>('addRow', { database: db, title: 'Old notes' })
    const [view] = (await employee.action<Queried>('queryView', { database: db })).views
    const kept = async (state: string) => {
      await employee.action('updateView', { view: view!.id, filters: [{ property: check.id, op: 'is', value: state }] })
      return titles(await employee.action<Queried>('queryView', { database: db, view: view!.id }))
    }
    return { db, check, policy, kept }
  }

  it('marks a row verified by a person until a time or for good, and filters by it', async () => {
    const { db, check, policy, kept } = await verifiable('Wiki')
    await expect(employee.action('addProperty', { database: db, name: 'Second', type: 'verification' })).rejects.toMatchObject({ status: 409 })
    const until = new Date(Date.now() + 7 * DAY).toISOString()
    const values = await employee.action<Record<string, Verified>>('verifyRow', { row: policy, property: check.id, until })
    expect(values[check.id]).toMatchObject({ by: people.employee.id, expired: false })
    expect(Date.parse(values[check.id]!.until!)).toBe(Date.parse(until))
    expect(await kept('verified')).toEqual(['Travel policy'])
    expect(await kept('none')).toEqual(['Old notes'])

    const again = await employee.action<Record<string, Verified>>('verifyRow', { row: policy, property: check.id })
    expect(again[check.id]).toMatchObject({ expired: false, until: null })
    expect((await employee.action<Record<string, Verified>>('unverifyRow', { row: policy, property: check.id }))[check.id]).toBeNull()
    expect(await kept('none')).toEqual(['Old notes', 'Travel policy'])
  })

  it('lets a verification run out on its timer', async () => {
    const { check, policy, kept } = await verifiable('Runbook')
    await employee.action('verifyRow', { row: policy, property: check.id, until: new Date(Date.now() + 7 * DAY).toISOString() })
    await client.triggers.fire('expireVerification', `verify:${policy}:${check.id}`)
    await settle()
    const read = await employee.action<{ row: { values: Record<string, Verified> } }>('row', { page: policy })
    expect(read.row.values[check.id]).toMatchObject({ expired: true, by: people.employee.id })
    expect(await kept('expired')).toEqual(['Travel policy'])
    expect(await kept('verified')).toEqual([])
  })

  it('refuses times out of reach and people who may not change the row, and drops its records with the property', async () => {
    const { db } = await database('Handbook')
    const check = await employee.action<Property>('addProperty', { database: db, name: 'Verified', type: 'verification' })
    const row = (await employee.action<Made>('addRow', { database: db, title: 'Onboarding' })).id
    await expect(employee.action('verifyRow', { row, property: check.id, until: new Date(Date.now() - DAY).toISOString() })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('verifyRow', { row, property: check.id, until: new Date(Date.now() + 500 * DAY).toISOString() })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('setCell', { row, property: check.id, value: true })).rejects.toMatchObject({ status: 422 })
    await employee.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('verifyRow', { row, property: check.id })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('unverifyRow', { row, property: check.id })).rejects.toMatchObject({ status: 403 })

    await employee.action('verifyRow', { row, property: check.id })
    await employee.action('deleteProperty', { database: db, property: check.id })
    await settle()
    expect(await employee.collection('verifications').list({ where: { database: db }, limit: 5 })).toEqual([])
  })
})
