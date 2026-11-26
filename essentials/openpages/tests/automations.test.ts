import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string }
type Option = { id: string; label: string }
type Property = { id: string; name: string; type: string; options?: Option[] }
type Values = Record<string, unknown>
type Automation = { id: string; name: string; on: boolean; next: string | null; lastRun: string | null; lastStatus: 'done' | 'failed' | null; lastError: string | null; steps: { kind: string }[] }
type Listed = { automations: Automation[]; writable: boolean }

const employee = as('employee')
const colleague = as('colleague')

async function settle(): Promise<void> {
  for (let i = 0; i < 60 && !(await client.triggers.settle()).settled; i++);
}

async function places(): Promise<Entered> {
  return employee.action<Entered>('enter', {})
}

async function database(title: string, parent: string) {
  return (await employee.action<Made>('createDatabase', { parent, title })).id
}

const property = (database: string, name: string, type: string, extra: Record<string, unknown> = {}) => employee.action<Property>('addProperty', { database, name, type, ...extra })
const valuesOf = async (row: string, by = employee) => ((await by.action<{ row: { values: Values } }>('row', { page: row })).row.values)
const listed = (database: string) => employee.action<Listed>('automations', { database })
const today = () => new Date().toISOString().slice(0, 10)

async function related() {
  const { own, company } = await places()
  const [{ projects, health, project }, { tasks, done }] = await Promise.all([
    (async () => {
      const projects = await database('Projects', own)
      const health = (await property(projects, 'Health', 'text')).id
      const project = (await employee.action<Made>('addRow', { database: projects, title: 'Apollo' })).id
      return { projects, health, project }
    })(),
    (async () => {
      const tasks = await database('Tasks', company)
      return { tasks, done: (await property(tasks, 'Done', 'checkbox')).id }
    })(),
  ])
  const link = (await property(tasks, 'Project', 'relation', { relation: projects })).id
  const task = (await employee.action<Made>('addRow', { database: tasks, title: 'Launch', values: { [link]: [project] } })).id
  const automation = (await employee.action<Automation>('saveAutomation', { database: tasks, name: 'Roll up', trigger: { kind: 'edited', property: done, value: true }, steps: [{ kind: 'editRelated', relation: link, values: [{ property: health, mode: 'set', value: 'moving' }] }] })).id
  return { projects, tasks, health, done, project, task, automation }
}

describe('database automations', () => {
  it('[S151] fills a new row as the person who added it, and keeps who ran it and how the run went', async () => {
    const { own } = await places()
    const db = await database('Requests', own)
    const status = await property(db, 'Status', 'status')
    const opened = await property(db, 'Opened', 'date')
    const owner = await property(db, 'Owner', 'person')
    const notes = await property(db, 'Notes', 'text')
    const saved = await employee.action<Automation>('saveAutomation', {
      database: db,
      name: 'Triage',
      trigger: { kind: 'added' },
      steps: [{ kind: 'edit', values: [{ property: status.id, mode: 'set', value: status.options![1]!.id }, { property: opened.id, mode: 'now' }, { property: owner.id, mode: 'me' }, { property: notes.id, mode: 'clear' }] }],
      zone: 'UTC',
    })
    expect(saved).toMatchObject({ name: 'Triage', on: true, next: null, lastRun: null })

    const row = await employee.action<Made>('addRow', { database: db, title: 'Laptop', values: { [notes.id]: 'from the form' } })
    await settle()
    expect(await valuesOf(row.id)).toMatchObject({ [status.id]: status.options![1]!.id, [opened.id]: { start: today(), end: null }, [owner.id]: [people.employee.id], [notes.id]: null })
    const runs = await client.triggers.runs({ trigger: 'automate', limit: 50 })
    expect(runs.filter((r) => r.event.kind === 'timer' && r.event.key === `automate:${row.id}:added`)).toEqual([expect.objectContaining({ status: 'done', actor: people.employee.id })])
    const [after] = (await listed(db)).automations
    expect(after).toMatchObject({ lastStatus: 'done', lastError: null })
    expect(after!.lastRun).not.toBeNull()

    await employee.action('setAutomation', { id: saved.id, on: false })
    const quiet = await employee.action<Made>('addRow', { database: db, title: 'Desk' })
    await settle()
    expect((await valuesOf(quiet.id))[status.id]).toBeNull()
  })

  it('[S152] notifies chosen people and the people of a property when a property is edited to a value, and only then', async () => {
    const { company } = await places()
    const db = await database('Approvals', company)
    const state = await property(db, 'State', 'select', { options: [{ label: 'Open' }, { label: 'Approved' }] })
    const approver = await property(db, 'Approver', 'person')
    const amount = await property(db, 'Amount', 'number')
    const approved = state.options!.find((o) => o.label === 'Approved')!.id
    await employee.action('saveAutomation', {
      database: db,
      name: 'Approved',
      trigger: { kind: 'edited', property: state.id, value: approved },
      conditions: [{ property: amount.id, op: 'gte', value: 100 }],
      steps: [{ kind: 'notify', people: [people.member.id], property: approver.id, message: 'Ready to pay' }],
    })
    const big = await employee.action<Made>('addRow', { database: db, title: 'Invoice 7', values: { [approver.id]: [people.colleague.id], [amount.id]: 250 } })
    const small = await employee.action<Made>('addRow', { database: db, title: 'Invoice 8', values: { [approver.id]: [people.colleague.id], [amount.id]: 20 } })
    await employee.action('setCell', { row: big.id, property: amount.id, value: 300 })
    await employee.action('setCell', { row: small.id, property: state.id, value: approved })
    await settle()
    const told = async (persona: 'colleague' | 'member', row: string) => (await createTestClient(app, { as: persona }).notifications.list({ limit: 100 })).items.filter((n) => n.path === `/pages/${row}`)
    expect(await told('colleague', big.id)).toEqual([])
    expect(await told('colleague', small.id)).toEqual([])

    await employee.action('setCells', { row: big.id, values: { [state.id]: approved } })
    await settle()
    for (const persona of ['colleague', 'member'] as const) expect((await told(persona, big.id)).map((n) => [n.title, n.body])).toEqual([['Approved: Invoice 7', 'Ready to pay']])
  })

  it('[S153] edits the related rows as the person', async () => {
    const { project, task, health, done } = await related()
    await employee.action('setCell', { row: task, property: done, value: true })
    await settle()
    expect((await valuesOf(project))[health]).toBe('moving')
  })

  it('[S153] fails the run where the person may not change the related rows', async () => {
    const { project, task, tasks, health, done, automation } = await related()
    await colleague.action('setCell', { row: task, property: done, value: true })
    await settle()
    expect((await valuesOf(project))[health]).toBeNull()
    const after = (await listed(tasks)).automations.find((a) => a.id === automation)
    expect(after).toMatchObject({ lastStatus: 'failed' })
    expect(after!.lastError).toBeTruthy()
  })

  it('[S153] lets only people who may change a database save its automations, and delete them', async () => {
    const { own, company } = await places()
    const [projects, tasks] = await Promise.all([database('Projects', own), database('Tasks', company)])
    const done = await property(tasks, 'Done', 'checkbox')
    const saved = await employee.action<Automation>('saveAutomation', { database: tasks, name: 'Reset', trigger: { kind: 'added' }, steps: [{ kind: 'edit', values: [{ property: done.id, mode: 'clear' }] }] })
    await expect(colleague.action('saveAutomation', { database: projects, name: 'Mine', trigger: { kind: 'added' }, steps: [{ kind: 'edit', values: [{ property: done.id, mode: 'clear' }] }] })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('deleteAutomation', { id: saved.id })).resolves.toMatchObject({ deleted: saved.id })
    expect((await listed(tasks)).automations).toEqual([])
  })

  it('[S154] never sets itself off again, and stops a chain of automations three deep', async () => {
    const { own } = await places()
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Switches', setup: { properties: [{ name: 'Flag', type: 'checkbox' }, { name: 'Count', type: 'number' }], views: [] } })).id
    const named = (await employee.action<{ properties: Property[] }>('queryView', { database: db })).properties
    const flag = named.find((p) => p.name === 'Flag')!
    const count = named.find((p) => p.name === 'Count')!
    const ids = await Promise.all(
      ([['Off again', true, false], ['On again', false, true]] as const).map(async ([name, to, set]) => (await employee.action<Automation>('saveAutomation', { database: db, name, trigger: { kind: 'edited', property: flag.id, value: to }, steps: [{ kind: 'edit', values: [{ property: flag.id, mode: 'set', value: set }] }] })).id),
    )
    await employee.action('saveAutomation', { database: db, name: 'Count', trigger: { kind: 'edited', property: flag.id }, steps: [{ kind: 'edit', values: [{ property: count.id, mode: 'set', value: 1 }] }] })
    const row = await employee.action<Made>('addRow', { database: db, title: 'Lamp' })
    await employee.action('setCell', { row: row.id, property: flag.id, value: true })
    await settle()
    const runs = (await client.triggers.runs({ trigger: 'automate', limit: 200 })).filter((r) => r.event.kind === 'timer' && r.event.key.startsWith(`automate:${row.id}:`) && !r.event.key.endsWith(':added'))
    expect(runs.length).toBeLessThanOrEqual(4)
    expect(runs.every((r) => r.status === 'done')).toBe(true)
    expect(await valuesOf(row.id)).toMatchObject({ [flag.id]: true, [count.id]: 1 })
    const ran = (await listed(db)).automations.filter((a) => ids.includes(a.id))
    expect(ran.map((a) => a.lastStatus)).toEqual(['done', 'done'])
  })

  it('[S155] runs every day as the app on the rows its conditions keep, adds a row once, and moves on to the next day', async () => {
    const { own } = await places()
    const db = await database('Chores', own)
    const due = await property(db, 'Due', 'date')
    const late = await property(db, 'Late', 'checkbox')
    const old = await employee.action<Made>('addRow', { database: db, title: 'Taxes', values: { [due.id]: '2020-01-01' } })
    const fresh = await employee.action<Made>('addRow', { database: db, title: 'Plants', values: { [due.id]: '2999-01-01' } })
    await expect(employee.action('saveAutomation', { database: db, name: 'Bad', trigger: { kind: 'daily', at: '08:00' }, steps: [{ kind: 'edit', values: [{ property: late.id, mode: 'me' }] }] })).rejects.toMatchObject({ status: 422 })
    const saved = await employee.action<Automation>('saveAutomation', {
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
    })
    expect(saved.next).not.toBeNull()
    const first = (await employee.collection('automations').get(saved.id))!.timer!
    await client.triggers.fire('automationDue', first)
    await settle()
    expect((await valuesOf(old.id))[late.id]).toBe(true)
    expect((await valuesOf(fresh.id))[late.id]).toBe(false)
    const rows = await employee.collection('cells').list({ where: { database: db, title: 'Review the late chores' } })
    expect(rows).toHaveLength(1)
    const runs = (await client.triggers.runs({ trigger: 'automationDue', limit: 50 })).filter((r) => r.event.kind === 'timer' && r.event.key === first)
    expect(runs).toEqual([expect.objectContaining({ status: 'done' })])
    const moved = (await employee.collection('automations').get(saved.id))!
    expect(moved.timer).not.toBe(first)
    expect(moved.lastStatus).toBe('done')

    await client.triggers.fire('automationDue', first).catch(() => null)
    await settle()
    expect(await employee.collection('cells').list({ where: { database: db, title: 'Review the late chores' } })).toHaveLength(1)

    await employee.action('deleteAutomation', { id: saved.id })
    expect((await listed(db)).automations).toEqual([])
  })
})
