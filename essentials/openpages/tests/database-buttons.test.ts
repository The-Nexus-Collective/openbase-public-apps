import { beforeAll, describe, expect, it } from 'vitest'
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

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function database(title: string): Promise<string> {
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

const addProperty = (database: string, name: string, type: string, more: Record<string, unknown> = {}) => employee.action<Property>('addProperty', { database, name, type, ...more })
const addRow = async (database: string, title: string) => (await employee.action<Made>('addRow', { database, title })).id
const titles = (q: Queried) => q.rows.map((r) => r.title).sort()

describe('button properties', () => {
  it('set values on the row they are pressed on and say what to open', async () => {
    const [db, guide] = await Promise.all([database('Requests'), employee.action<Made>('createPage', { parent: own, title: 'How we close requests' }).then((p) => p.id)])
    const [status, row] = await Promise.all([addProperty(db, 'Status', 'status'), addRow(db, 'New laptop')])
    const owner = await addProperty(db, 'Owner', 'person')
    const finished = status.options!.find((o) => o.label === 'Done')!.id

    const close = await addProperty(db, 'Close', 'button', { button: { set: { [status.id]: finished, [owner.id]: '@me' }, page: guide } })
    expect(close.button).toMatchObject({ page: guide })

    const pressed = await employee.action<Pressed>('pressButton', { row, property: close.id })
    expect(pressed.page).toBe(guide)
    expect(pressed.url).toBeNull()
    expect(pressed.values[status.id]).toBe(finished)
    expect(pressed.values[owner.id]).toEqual([people.employee.id])
    expect(pressed.values[close.id]).toBeNull()
  })

  it('set a date and a checkbox on the row they are pressed on', async () => {
    const db = await database('Requests')
    const [closed, row] = await Promise.all([addProperty(db, 'Closed on', 'date'), addRow(db, 'New laptop')])
    const done = await addProperty(db, 'Done', 'checkbox')
    const close = await addProperty(db, 'Close', 'button', { button: { set: { [closed.id]: '@today', [done.id]: true } } })

    const pressed = await employee.action<Pressed>('pressButton', { row, property: close.id, today: '2026-11-25' })
    expect(pressed.values[closed.id]).toEqual({ start: '2026-11-25', end: null })
    expect(pressed.values[done.id]).toBe(true)
  })

  it('opens a link, and keeps a changed one', async () => {
    const db = await database('Requests')
    const [help, row] = await Promise.all([addProperty(db, 'Help', 'button', { button: { url: 'https://example.com/help' } }), addRow(db, 'New laptop')])
    const [opened] = await Promise.all([employee.action<Pressed>('pressButton', { row, property: help.id }), employee.action('sharePage', { id: db, viewers: [people.colleague.id] })])
    expect(opened).toMatchObject({ url: 'https://example.com/help', page: null })

    const changed = await employee.action<Property>('changeProperty', { database: db, property: help.id, button: { url: 'https://example.com/faq' } })
    expect(changed.button).toEqual({ url: 'https://example.com/faq' })
    expect(await colleague.action<Pressed>('pressButton', { row, property: help.id })).toMatchObject({ url: 'https://example.com/faq' })
  })

  it('lets only those who may change the row press a button that sets values, and keeps buttons apart from values', async () => {
    const db = await database('Requests')
    const [done, row] = await Promise.all([addProperty(db, 'Done', 'checkbox'), addRow(db, 'New laptop')])
    const close = await addProperty(db, 'Close', 'button', { button: { set: { [done.id]: true } } })
    await Promise.all([
      employee.action('sharePage', { id: db, viewers: [people.colleague.id] }),
      expect(employee.action('changeProperty', { database: db, property: done.id, button: { url: 'https://example.com' } })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row, property: close.id, value: 'x' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('pressButton', { row, property: done.id })).rejects.toMatchObject({ status: 422 }),
    ])
    await expect(colleague.action('pressButton', { row, property: close.id })).rejects.toMatchObject({ status: 403 })
  })

  it('refuse what a button cannot do', async () => {
    const db = await database('Orders')
    const [total, queried] = await Promise.all([addProperty(db, 'Total', 'number'), employee.action<Queried>('queryView', { database: db })])
    const doubled = await addProperty(db, 'Doubled', 'formula', { formula: 'prop("Total") * 2' })
    const bad = (button: unknown) => expect(addProperty(db, 'Go', 'button', { button })).rejects.toMatchObject({ status: 422 })
    await Promise.all([bad({}), bad({ url: 'ftp://example.com' }), bad({ set: { [doubled.id]: 4 } }), bad({ set: { [total.id]: 'many' } }), bad({ url: 'https://example.com', page: db })])
    const button = await addProperty(db, 'Reset', 'button', { button: { set: { [total.id]: 0 } } })
    const [view] = queried.views
    await Promise.all([
      expect(employee.action('updateView', { view: view!.id, filters: [{ property: button.id, op: 'filled' }] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('updateView', { view: view!.id, sorts: [{ property: button.id, direction: 'asc' }] })).rejects.toMatchObject({ status: 422 }),
    ])
  })
})

describe('verification', () => {
  async function verifiable(title: string) {
    const db = await database(title)
    const [check, policy] = await Promise.all([addProperty(db, 'Verified', 'verification'), addRow(db, 'Travel policy'), addRow(db, 'Old notes')])
    const kept = async (state: string) => {
      const view = await employee.action<{ id: string }>('createView', { database: db, name: state, type: 'table', filters: [{ property: check.id, op: 'is', value: state }] })
      return titles(await employee.action<Queried>('queryView', { database: db, view: view.id }))
    }
    return { db, check, policy, kept }
  }

  it('marks a row verified by a person until a time, and filters by it', async () => {
    const { db, check, policy, kept } = await verifiable('Wiki')
    const until = new Date(Date.now() + 7 * DAY).toISOString()
    const [values] = await Promise.all([
      employee.action<Record<string, Verified>>('verifyRow', { row: policy, property: check.id, until }),
      expect(addProperty(db, 'Second', 'verification')).rejects.toMatchObject({ status: 409 }),
    ])
    expect(values[check.id]).toMatchObject({ by: people.employee.id, expired: false })
    expect(Date.parse(values[check.id]!.until!)).toBe(Date.parse(until))
    await Promise.all([expect(kept('verified')).resolves.toEqual(['Travel policy']), expect(kept('none')).resolves.toEqual(['Old notes'])])
  })

  it('marks a row verified for good, and takes the mark away', async () => {
    const { check, policy, kept } = await verifiable('Wiki')
    await employee.action('verifyRow', { row: policy, property: check.id, until: new Date(Date.now() + 7 * DAY).toISOString() })
    const again = await employee.action<Record<string, Verified>>('verifyRow', { row: policy, property: check.id })
    expect(again[check.id]).toMatchObject({ expired: false, until: null })
    expect((await employee.action<Record<string, Verified>>('unverifyRow', { row: policy, property: check.id }))[check.id]).toBeNull()
    expect(await kept('none')).toEqual(['Old notes', 'Travel policy'])
  })

  describe('once a verification runs out', () => {
    const expired = {} as Record<'read' | 'filtered', Awaited<ReturnType<typeof verifiable>>>

    beforeAll(async () => {
      const [read, filtered] = await Promise.all([verifiable('Runbook'), verifiable('Runbook')])
      Object.assign(expired, { read, filtered })
      const until = new Date(Date.now() + 7 * DAY).toISOString()
      await Promise.all([read, filtered].map((v) => employee.action('verifyRow', { row: v.policy, property: v.check.id, until })))
      await Promise.all([read, filtered].map((v) => client.triggers.fire('expireVerification', `verify:${v.policy}:${v.check.id}`)))
      await settle()
    })

    it('lets a verification run out on its timer', async () => {
      const { check, policy, kept } = expired.read
      const [read, shown] = await Promise.all([employee.action<{ row: { values: Record<string, Verified> } }>('row', { page: policy }), kept('expired')])
      expect(read.row.values[check.id]).toMatchObject({ expired: true, by: people.employee.id })
      expect(shown).toEqual(['Travel policy'])
    })

    it('keeps a verification run out of the verified rows', async () => {
      expect(await expired.filtered.kept('verified')).toEqual([])
    })
  })

  it('refuses times out of reach and people who may not change the row', async () => {
    const db = await database('Handbook')
    const [check, row] = await Promise.all([addProperty(db, 'Verified', 'verification'), addRow(db, 'Onboarding')])
    await Promise.all([
      expect(employee.action('verifyRow', { row, property: check.id, until: new Date(Date.now() - DAY).toISOString() })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('verifyRow', { row, property: check.id, until: new Date(Date.now() + 500 * DAY).toISOString() })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('setCell', { row, property: check.id, value: true })).rejects.toMatchObject({ status: 422 }),
      employee.action('sharePage', { id: db, viewers: [people.colleague.id] }),
    ])
    await Promise.all([
      expect(colleague.action('verifyRow', { row, property: check.id })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('unverifyRow', { row, property: check.id })).rejects.toMatchObject({ status: 403 }),
    ])
  })

  it('drops the records of a verification with the property', async () => {
    const db = await database('Handbook')
    const [check, row] = await Promise.all([addProperty(db, 'Verified', 'verification'), addRow(db, 'Onboarding')])
    await employee.action('verifyRow', { row, property: check.id })
    await employee.action('deleteProperty', { database: db, property: check.id })
    await settle()
    expect(await employee.collection('verifications').list({ where: { database: db }, limit: 5 })).toEqual([])
  })
})
