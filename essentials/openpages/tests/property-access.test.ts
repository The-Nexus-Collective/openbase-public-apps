import { beforeAll, describe, expect, it } from 'vitest'
import type { PropertyAccess } from '../shared/property-access'
import { as, people } from './helpers'

type Entered = { own: string; company: string | null }
type Prop = { id: string; slot: string }
type Queried = { rows: { id: string; values: Record<string, unknown> }[]; myAccess: Record<string, string>; propertyAccess: Record<string, PropertyAccess> }

describe('property access in a database', () => {
  const employee = as('employee')
  const colleague = as('colleague')
  const member = as('member')
  let ownSpace: Promise<string> | undefined
  const own = () => (ownSpace ??= employee.action<Entered>('enter', {}).then((e) => e.own))
  beforeAll(async () => {
    await own()
  })
  async function deals() {
    const db = (await employee.action<{ id: string }>('createDatabase', { parent: await own(), title: 'Deals', setup: { properties: [{ name: 'Amount', type: 'number' }, { name: 'Owner', type: 'person' }], views: [] } })).id
    const [{ properties }] = await Promise.all([
      employee.action<{ properties: (Prop & { name: string })[] }>('queryView', { database: db }),
      employee.action('sharePage', { id: db, editors: [people.employee.id], contributors: [people.colleague.id, people.member.id] }),
    ])
    const [amount, owner] = ['Amount', 'Owner'].map((name) => properties.find((p) => p.name === name)!.id) as [string, string]
    const [made] = await Promise.all([
      employee.action<{ id: string }>('addRow', { database: db, title: 'Acme', values: { [amount]: 90000, [owner]: [people.colleague.id] } }),
      employee.action('setPropertyAccess', { database: db, property: amount, access: { default: 'none', except: [{ person: people.employee.id, level: 'write' }, { property: owner, level: 'read' }] } }),
    ])
    return { db, row: made.id, amount, owner }
  }

  it('[S184] hides a property from everyone its access leaves out, on every read, and refuses their edits', async () => {
    const ids = await deals()
    const [seen, cells, theirs, ours] = await Promise.all([
      member.action<Queried>('queryView', { database: ids.db }),
      member.collection('cells').list({ where: { database: ids.db } }),
      colleague.action<Queried>('queryView', { database: ids.db }),
      employee.action<Queried>('queryView', { database: ids.db }),
    ])
    expect(seen.rows[0]?.values[ids.amount] ?? null).toBeNull()
    expect(seen.myAccess[ids.amount]).toBe('none')
    expect(JSON.stringify(cells)).not.toContain('90000')
    expect(theirs.rows[0]?.values[ids.amount]).toBe(90000)
    expect(ours.rows[0]?.values[ids.amount]).toBe(90000)
    await Promise.all([
      expect(member.action('setCell', { row: ids.row, property: ids.amount, value: 1 })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('setCell', { row: ids.row, property: ids.amount, value: 1 })).rejects.toMatchObject({ status: 403 }),
    ])
  })

  it('[S185] sorts and filters by a hidden property only among what the person reads', async () => {
    const ids = await deals()
    const view = await member.action<Queried & { view: { id: string } }>('queryView', { database: ids.db })
    expect(view.rows).toHaveLength(1)
    await member.action('setMyView', { view: view.view.id, filters: [{ property: ids.amount, op: 'gt', value: 1000 }], sorts: [{ property: ids.amount, direction: 'desc' }] })
    expect((await member.action<Queried>('queryView', { database: ids.db })).rows).toHaveLength(0)
  })

  it('[S186] lets only people with full access set it, and opens the property again when it is taken away', async () => {
    const ids = await deals()
    await Promise.all([
      expect(colleague.action('setPropertyAccess', { database: ids.db, property: ids.amount, access: null })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('deleteProperty', { database: ids.db, property: ids.amount })).rejects.toMatchObject({ status: 403 }),
      employee.action('setPropertyAccess', { database: ids.db, property: ids.amount, access: null }),
    ])
    expect((await member.action<Queried>('queryView', { database: ids.db })).rows[0]?.values[ids.amount]).toBe(90000)
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
