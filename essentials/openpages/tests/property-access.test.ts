import { describe, expect, it } from 'vitest'
import type { PropertyAccess } from '../shared/property-access'
import { as, people } from './helpers'

type Entered = { own: string; company: string | null }
type Prop = { id: string; slot: string }
type Queried = { rows: { id: string; values: Record<string, unknown> }[]; myAccess: Record<string, string>; propertyAccess: Record<string, PropertyAccess> }

describe('property access in a database', () => {
  const employee = as('employee')
  const colleague = as('colleague')
  const member = as('member')
  async function deals() {
    const own = (await employee.action<Entered>('enter', {})).own
    const db = (await employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Deals' })).id
    const amount = (await employee.action<Prop>('addProperty', { database: db, name: 'Amount', type: 'number' })).id
    const owner = (await employee.action<Prop>('addProperty', { database: db, name: 'Owner', type: 'person' })).id
    const row = (await employee.action<{ id: string }>('addRow', { database: db, title: 'Acme', values: { [amount]: 90000, [owner]: [people.colleague.id] } })).id
    await employee.action('sharePage', { id: db, editors: [people.employee.id], contributors: [people.colleague.id, people.member.id] })
    await employee.action('setPropertyAccess', { database: db, property: amount, access: { default: 'none', except: [{ person: people.employee.id, level: 'write' }, { property: owner, level: 'read' }] } })
    return { db, row, amount, owner }
  }

  it('[S184] hides a property from everyone its access leaves out, on every read, and refuses their edits', async () => {
    const ids = await deals()
    const seen = await member.action<Queried>('queryView', { database: ids.db })
    expect(seen.rows[0]?.values[ids.amount] ?? null).toBeNull()
    expect(seen.myAccess[ids.amount]).toBe('none')
    expect(JSON.stringify(await member.collection('cells').list({ where: { database: ids.db } }))).not.toContain('90000')
    expect((await colleague.action<Queried>('queryView', { database: ids.db })).rows[0]?.values[ids.amount]).toBe(90000)
    expect((await employee.action<Queried>('queryView', { database: ids.db })).rows[0]?.values[ids.amount]).toBe(90000)
    await expect(member.action('setCell', { row: ids.row, property: ids.amount, value: 1 })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('setCell', { row: ids.row, property: ids.amount, value: 1 })).rejects.toMatchObject({ status: 403 })
  })

  it('[S185] sorts and filters by a hidden property only among what the person reads', async () => {
    const ids = await deals()
    const view = await member.action<Queried>('queryView', { database: ids.db })
    expect(view.rows).toHaveLength(1)
    await member.action('setMyView', { view: (await member.action<{ view: { id: string } }>('queryView', { database: ids.db })).view.id, filters: [{ property: ids.amount, op: 'gt', value: 1000 }], sorts: [{ property: ids.amount, direction: 'desc' }] })
    expect((await member.action<Queried>('queryView', { database: ids.db })).rows).toHaveLength(0)
  })

  it('[S186] lets only people with full access set it, and opens the property again when it is taken away', async () => {
    const ids = await deals()
    await expect(colleague.action('setPropertyAccess', { database: ids.db, property: ids.amount, access: null })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('deleteProperty', { database: ids.db, property: ids.amount })).rejects.toMatchObject({ status: 403 })
    await employee.action('setPropertyAccess', { database: ids.db, property: ids.amount, access: null })
    expect((await member.action<Queried>('queryView', { database: ids.db })).rows[0]?.values[ids.amount]).toBe(90000)
  })
})
