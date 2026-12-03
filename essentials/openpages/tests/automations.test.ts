import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string }
type Option = { id: string; label: string }
type Property = { id: string; name: string; type: string; options?: Option[] }
type Values = Record<string, unknown>
type Automation = { id: string; name: string; on: boolean; next: string | null; lastRun: string | null; lastStatus: 'done' | 'failed' | null; lastError: string | null; steps: { kind: string }[] }
type Listed = { automations: Automation[]; writable: boolean }

const employee = as('employee')
const colleague = as('colleague')


let own = ''
let company = ''
beforeAll(async () => {
  const entered = await employee.action<Entered>('enter', {})
  own = entered.own
  company = entered.company
})

async function database(title: string, parent: string) {
  return (await employee.action<Made>('createDatabase', { parent, title })).id
}

async function made(title: string, parent: string, properties: { name: string; type: string; options?: string[] }[]) {
  const db = await employee.action<Made>('createDatabase', { parent, title, setup: { properties, views: [] } })
  const listed = (await employee.action<{ properties: Property[] }>('queryView', { database: db.id })).properties
  return { db: db.id, named: (name: string) => listed.find((p) => p.name === name)! }
}

const property = (database: string, name: string, type: string, extra: Record<string, unknown> = {}) => employee.action<Property>('addProperty', { database, name, type, ...extra })
const valuesOf = async (row: string, by = employee) => ((await by.action<{ row: { values: Values } }>('row', { page: row })).row.values)
const listed = (database: string) => employee.action<Listed>('automations', { database })
const today = () => new Date().toISOString().slice(0, 10)

async function related() {
  const [projects, tasks] = await Promise.all([database('Projects', own), database('Tasks', company)])
  const [health, project, done, link] = await Promise.all([
    property(projects, 'Health', 'text'),
    employee.action<Made>('addRow', { database: projects, title: 'Apollo' }),
    property(tasks, 'Done', 'checkbox'),
    property(tasks, 'Project', 'relation', { relation: projects }),
  ])
  const [task, automation] = await Promise.all([
    employee.action<Made>('addRow', { database: tasks, title: 'Launch', values: { [link.id]: [project.id] } }).then((m) => m.id),
    employee.action<Automation>('saveAutomation', { database: tasks, name: 'Roll up', trigger: { kind: 'edited', property: done.id, value: true }, steps: [{ kind: 'editRelated', relation: link.id, values: [{ property: health.id, mode: 'set', value: 'moving' }] }] }).then((a) => a.id),
  ])
  return { projects, tasks, health: health.id, done: done.id, project: project.id, task, automation }
}

async function triage() {
  const { db, named } = await made('Requests', own, [{ name: 'Status', type: 'status' }, { name: 'Opened', type: 'date' }, { name: 'Owner', type: 'person' }, { name: 'Notes', type: 'text' }])
  const [status, opened, owner, notes] = [named('Status'), named('Opened'), named('Owner'), named('Notes')]
  const saved = await employee.action<Automation>('saveAutomation', {
    database: db,
    name: 'Triage',
    trigger: { kind: 'added' },
    steps: [{ kind: 'edit', values: [{ property: status.id, mode: 'set', value: status.options![1]!.id }, { property: opened.id, mode: 'now' }, { property: owner.id, mode: 'me' }, { property: notes.id, mode: 'clear' }] }],
    zone: 'UTC',
  })
  return { db, status, opened, owner, notes, saved }
}

async function approvals() {
  const { db, named } = await made('Approvals', company, [{ name: 'State', type: 'select', options: ['Open', 'Approved'] }, { name: 'Approver', type: 'person' }, { name: 'Amount', type: 'number' }])
  const [state, approver, amountOf] = [named('State'), named('Approver'), named('Amount')]
  const approved = state.options!.find((o) => o.label === 'Approved')!.id
  const invoice = (title: string, amount: number) => ({ database: db, title, values: { [approver.id]: [people.colleague.id], [amountOf.id]: amount } })
  const [, big, small] = await Promise.all([
    employee.action('saveAutomation', {
      database: db,
      name: 'Approved',
      trigger: { kind: 'edited', property: state.id, value: approved },
      conditions: [{ property: amountOf.id, op: 'gte', value: 100 }],
      steps: [{ kind: 'notify', people: [people.member.id], property: approver.id, message: 'Ready to pay' }],
    }),
    employee.action<Made>('addRow', invoice('Invoice 7', 250)),
    employee.action<Made>('addRow', invoice('Invoice 8', 20)),
  ])
  return { state, amount: amountOf, approved, big, small }
}

const told = async (persona: 'colleague' | 'member', row: string) => (await createTestClient(app, { as: persona }).notifications.list({ limit: 100 })).items.filter((n) => n.path === `/pages/${row}`)

describe('database automations', () => {
  it('fills a new row as the person who added it, and keeps who ran it and how the run went', async () => {
    const { db, status, opened, owner, notes, saved } = await triage()
    expect(saved).toMatchObject({ name: 'Triage', on: true, next: null, lastRun: null })

    const day = today()
    const row = await employee.action<Made>('addRow', { database: db, title: 'Laptop', values: { [notes.id]: 'from the form' } })
    await settle()
    const [filled, runs, { automations: [after] }] = await Promise.all([valuesOf(row.id), client.triggers.runs({ trigger: 'automate', limit: 200 }), listed(db)])
    expect(filled).toMatchObject({ [status.id]: status.options![1]!.id, [opened.id]: { end: null }, [owner.id]: [people.employee.id], [notes.id]: null })
    expect([day, today()]).toContain((filled[opened.id] as { start: string }).start)
    expect(runs.filter((r) => r.event.kind === 'timer' && r.event.key === `automate:${row.id}:added`)).toEqual([expect.objectContaining({ status: 'done', actor: people.employee.id })])
    expect(after).toMatchObject({ lastStatus: 'done', lastError: null })
    expect(after!.lastRun).not.toBeNull()
  })

  it('fills nothing once turned off', async () => {
    const { db, status, saved } = await triage()
    await employee.action('setAutomation', { id: saved.id, on: false })
    const quiet = await employee.action<Made>('addRow', { database: db, title: 'Desk' })
    await settle()
    expect((await valuesOf(quiet.id))[status.id]).toBeNull()
  })

  it('notifies chosen people and the people of a property when a property is edited to a value', async () => {
    const { state, approved, big } = await approvals()
    await employee.action('setCells', { row: big.id, values: { [state.id]: approved } })
    await settle()
    for (const seen of await Promise.all((['colleague', 'member'] as const).map((persona) => told(persona, big.id)))) expect(seen.map((n) => [n.title, n.body])).toEqual([['Approved: Invoice 7', 'Ready to pay']])
  })

  it('notifies nobody when another property is edited, or when the conditions leave the row out', async () => {
    const { state, amount, approved, big, small } = await approvals()
    await Promise.all([employee.action('setCell', { row: big.id, property: amount.id, value: 300 }), employee.action('setCell', { row: small.id, property: state.id, value: approved })])
    await settle()
    const [toBig, toSmall] = await Promise.all([told('colleague', big.id), told('colleague', small.id)])
    expect(toBig).toEqual([])
    expect(toSmall).toEqual([])
  })

  describe('with a task linked to a project', () => {
    const at = {} as Awaited<ReturnType<typeof related>>
    beforeAll(async () => {
      Object.assign(at, await related())
      await settle()
    })

    it('[S153] edits the related rows as the person', async () => {
      await employee.action('setCell', { row: at.task, property: at.done, value: true })
      await settle()
      expect((await valuesOf(at.project))[at.health]).toBe('moving')
    })
  })

  it('[S153] fails the run where the person may not change the related rows', async () => {
    const { project, task, tasks, health, done, automation } = await related()
    await colleague.action('setCell', { row: task, property: done, value: true })
    await settle()
    const [values, { automations }] = await Promise.all([valuesOf(project), listed(tasks)])
    expect(values[health]).toBeNull()
    const after = automations.find((a) => a.id === automation)
    expect(after).toMatchObject({ lastStatus: 'failed' })
    expect(after!.lastError).toBeTruthy()
  })

  it('[S153] lets only people who may change a database save its automations, and delete them', async () => {
    const [projects, tasks] = await Promise.all([database('Projects', own), database('Tasks', company)])
    const done = await property(tasks, 'Done', 'checkbox')
    const saved = await employee.action<Automation>('saveAutomation', { database: tasks, name: 'Reset', trigger: { kind: 'added' }, steps: [{ kind: 'edit', values: [{ property: done.id, mode: 'clear' }] }] })
    await Promise.all([
      expect(colleague.action('saveAutomation', { database: projects, name: 'Mine', trigger: { kind: 'added' }, steps: [{ kind: 'edit', values: [{ property: done.id, mode: 'clear' }] }] })).rejects.toMatchObject({ status: 404 }),
      expect(colleague.action('deleteAutomation', { id: saved.id })).resolves.toMatchObject({ deleted: saved.id }),
    ])
    expect((await listed(tasks)).automations).toEqual([])
  })

  describe('with automations that switch a flag back and forth', () => {
    const at = { db: '', row: '', flag: '', count: '', ids: [] as string[] }
    beforeAll(async () => {
      const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Switches', setup: { properties: [{ name: 'Flag', type: 'checkbox' }, { name: 'Count', type: 'number' }], views: [] } })).id
      const [{ properties }, row] = await Promise.all([employee.action<{ properties: Property[] }>('queryView', { database: db }), employee.action<Made>('addRow', { database: db, title: 'Lamp' })])
      const flag = properties.find((p) => p.name === 'Flag')!.id
      const count = properties.find((p) => p.name === 'Count')!.id
      const [ids] = await Promise.all([
        Promise.all(
          ([['Off again', true, false], ['On again', false, true]] as const).map(async ([name, to, set]) => (await employee.action<Automation>('saveAutomation', { database: db, name, trigger: { kind: 'edited', property: flag, value: to }, steps: [{ kind: 'edit', values: [{ property: flag, mode: 'set', value: set }] }] })).id),
        ),
        employee.action('saveAutomation', { database: db, name: 'Count', trigger: { kind: 'edited', property: flag }, steps: [{ kind: 'edit', values: [{ property: count, mode: 'set', value: 1 }] }] }),
      ])
      Object.assign(at, { db, row: row.id, flag, count, ids })
      await settle()
    })

    it('[S154] never sets itself off again, and stops a chain of automations three deep', async () => {
      await employee.action('setCell', { row: at.row, property: at.flag, value: true })
      await settle()
      const [allRuns, values, { automations }] = await Promise.all([client.triggers.runs({ trigger: 'automate', limit: 200 }), valuesOf(at.row), listed(at.db)])
      const runs = allRuns.filter((r) => r.event.kind === 'timer' && r.event.key.startsWith(`automate:${at.row}:`) && !r.event.key.endsWith(':added'))
      const switches = runs.map((r) => (r.event as unknown as { data: { changed: string[]; chain: string[] } }).data).filter((d) => d.changed.includes(at.flag))
      expect(switches.map((d) => d.chain).sort((a, b) => a.length - b.length)).toEqual([[], [at.ids[0]], at.ids])
      expect(runs.every((r) => r.status === 'done')).toBe(true)
      expect(values).toMatchObject({ [at.flag]: true, [at.count]: 1 })
      const ran = automations.filter((a) => at.ids.includes(a.id))
      expect(ran.map((a) => a.lastStatus)).toEqual(['done', 'done'])
    })
  })

  async function chores() {
    const { db, named } = await made('Chores', own, [{ name: 'Due', type: 'date' }, { name: 'Late', type: 'checkbox' }])
    const due = named('Due')
    const late = named('Late')
    const [old, saved] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Taxes', values: { [due.id]: '2020-01-01' } }),
      employee.action<Automation>('saveAutomation', {
        database: db,
        name: 'Morning',
        trigger: { kind: 'daily', at: '08:00' },
        conditions: [{ property: due.id, op: 'before', value: today() }],
        steps: [
          { kind: 'edit', values: [{ property: late.id, mode: 'set', value: true }] },
          { kind: 'addRow', title: 'Review the late chores', values: [{ property: due.id, mode: 'now' }] },
          { kind: 'notify', people: [people.employee.id], message: 'Chores are late' },
        ],
        zone: 'Europe/Oslo',
      }),
    ])
    return { db, due, late, old, saved }
  }

  it('[S155] runs every day as the app on the rows its conditions keep, adds a row, and moves on to the next day', async () => {
    const { db, due, late, old, saved } = await chores()
    const [fresh] = await Promise.all([
      employee.action<Made>('addRow', { database: db, title: 'Plants', values: { [due.id]: '2999-01-01' } }),
      expect(employee.action('saveAutomation', { database: db, name: 'Bad', trigger: { kind: 'daily', at: '08:00' }, steps: [{ kind: 'edit', values: [{ property: late.id, mode: 'me' }] }] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(saved.next).not.toBeNull()
    const first = `due:${saved.id}:${saved.next}`
    await client.triggers.fire('automationDue', first)
    await settle()
    const [oldValues, freshValues, rows, allRuns, moved] = await Promise.all([
      valuesOf(old.id),
      valuesOf(fresh.id),
      employee.collection('cells').list({ where: { database: db, title: 'Review the late chores' } }),
      client.triggers.runs({ trigger: 'automationDue', limit: 200 }),
      employee.collection('automations').get(saved.id),
    ])
    expect(oldValues[late.id]).toBe(true)
    expect(freshValues[late.id]).toBe(false)
    expect(rows).toHaveLength(1)
    expect(allRuns.filter((r) => r.event.kind === 'timer' && r.event.key === first)).toEqual([expect.objectContaining({ status: 'done' })])
    expect(moved!.timer).not.toBe(first)
    expect(moved!.lastStatus).toBe('done')
  })

  it('[S155] adds a row once when the same day fires again', async () => {
    const { db, saved } = await chores()
    const first = `due:${saved.id}:${saved.next}`
    await client.triggers.fire('automationDue', first)
    await settle()
    await client.triggers.fire('automationDue', first).catch(() => null)
    await settle()
    expect(await employee.collection('cells').list({ where: { database: db, title: 'Review the late chores' } })).toHaveLength(1)
  })

  it('[S155] deletes a daily automation', async () => {
    const { db, saved } = await chores()
    await employee.action('deleteAutomation', { id: saved.id })
    expect((await listed(db)).automations).toEqual([])
  })
})
