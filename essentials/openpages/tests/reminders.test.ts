import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Persona = 'employee' | 'colleague' | 'member'

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const clients = { employee, colleague, member }
const inbox = (persona: Persona) => createTestClient(app, { as: persona })

const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)
const text = (value: string) => ({ type: 'text', text: value, styles: {} })
const dated = (id: string, date: string, time = '') => ({ type: 'dateMention', props: { date, time, id } })
const envelope = (...inline: unknown[]) => ({ v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [text('Due '), ...inline], children: [] }], provenance: {} })

let own = ''
beforeAll(async () => {
  own = (await employee.action<Entered>('enter', {})).own
})

const upload = (content: unknown, by: Persona = 'employee') =>
  clients[by].files.upload(new Blob([JSON.stringify(content)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })

const create = async (parent: string, title: string) => (await employee.action<{ id: string }>('createPage', { parent, title })).id
const shareWithColleague = (page: string) => employee.action('sharePage', { id: page, editors: [people.colleague.id] })

const remind = (page: string, mention: string, date: string, remind: string, opts: { time?: string; zone?: string; by?: Persona } = {}) =>
  clients[opts.by ?? 'employee'].action('setReminder', { page, mention, date, time: opts.time ?? '', remind, zone: opts.zone ?? 'UTC' })

const rowsOf = (page: string, by: Persona = 'employee') => clients[by].collection('reminders').list({ where: { page } })

async function pending(page: string) {
  const runs = await client.triggers.runs({ trigger: 'remind', limit: 200 })
  return runs.filter((r) => r.status === 'pending' && r.event.kind === 'timer' && r.event.key.startsWith(`remind:${page}:`)).map((r) => ({ key: r.event.kind === 'timer' ? r.event.key : '', at: r.runAt, actor: r.actor }))
}

async function told(persona: Persona, page: string) {
  const { items } = await inbox(persona).notifications.list({ limit: 100 })
  return items.filter((n) => n.path === `/pages/${page}`).map((n) => n.title)
}

type Plan = { title: string; content: unknown; by?: Persona; shared?: boolean; inside?: boolean; reminder?: { mention: string; date: string; time?: string; by?: Persona } }
type Saved = { page: string; parent: string }

async function prepare(plan: Plan): Promise<Saved> {
  const by = plan.by ?? 'employee'
  const parent = plan.inside ? await create(own, 'Q3 Plans') : own
  const [page, file] = await Promise.all([create(parent, plan.title), upload(plan.content, by)])
  if (plan.shared) await shareWithColleague(page)
  await Promise.all([
    plan.reminder && remind(page, plan.reminder.mention, plan.reminder.date, 'on', { time: plan.reminder.time, by: plan.reminder.by }),
    clients[by].collection('pages').update(page, { content: file }),
  ])
  return { page, parent }
}

async function extract(pages: string[]) {
  await settle()
  await Promise.all(pages.map((page) => client.triggers.fire('extract', `extract:${page}`)))
  await settle()
}

function saving<K extends string>(plans: Record<K, Plan>): Record<K, Saved> {
  const saved = {} as Record<K, Saved>
  beforeAll(async () => {
    const keys = Object.keys(plans) as K[]
    const made = await Promise.all(keys.map((k) => prepare(plans[k])))
    keys.forEach((k, i) => (saved[k] = made[i]!))
    await extract(made.map((m) => m.page))
  })
  return saved
}

describe('reminders on dates mentioned on a page', () => {
  const due = day(3)

  describe('set on a page whose content was saved', () => {
    const saved = saving({
      listed: { title: 'Launch Plan', content: envelope(dated('m1', due, '09:00')) },
      colleagueSaved: { title: 'Offsite', content: envelope(dated('m2', day(30))), by: 'colleague', shared: true },
      othersKept: { title: 'Offsite', content: envelope(dated('m2', day(30)), text(' and even more')), shared: true, reminder: { mention: 'm2', date: day(30), by: 'colleague' } },
      beforeDate: { title: 'Launch Plan', content: envelope(text('nothing yet')), reminder: { mention: 'm4', date: day(20) } },
      turnedOff: { title: 'Launch Plan', content: envelope(dated('m5', day(20))) },
    })

    it('lists the reminders a person set on a page, with when each is due', async () => {
      const { page } = saved.listed
      await remind(page, 'm1', due, 'on', { time: '09:00' })
      expect((await employee.action<{ reminders: unknown[] }>('reminders', { page })).reminders).toEqual([{ mention: 'm1', remind: 'on', at: `${due}T09:00:00.000Z`, due: false, by: null }])
    })

    it('never makes a reminder from saved content', async () => {
      const { page } = saved.colleagueSaved
      await Promise.all([expect(rowsOf(page)).resolves.toEqual([]), expect(pending(page)).resolves.toEqual([])])
    })

    it('keeps a reminder set by someone else whoever saves next', async () => {
      const { page } = saved.othersKept
      const [rows, waiting] = await Promise.all([rowsOf(page, 'colleague'), pending(page), expect(remind(page, 'm3', day(-2), 'on')).rejects.toMatchObject({ status: 409 })])
      expect(rows.map((r) => r.person)).toEqual([people.colleague.id])
      expect(waiting).toHaveLength(1)
    })

    it('keeps a reminder set before its date was saved', async () => {
      expect(await rowsOf(saved.beforeDate.page)).toHaveLength(1)
    })

    it('cancels a reminder turned off', async () => {
      const { page } = saved.turnedOff
      await remind(page, 'm5', day(20), 'on')
      await remind(page, 'm5', day(20), '')
      await Promise.all([expect(rowsOf(page)).resolves.toEqual([]), expect(pending(page)).resolves.toEqual([])])
    })
  })

  describe('on a date removed or a page in the trash', () => {
    const saved = saving({
      removed: { title: 'Launch Plan', content: envelope(dated('m4', day(20))), reminder: { mention: 'm4', date: day(20) } },
      held: { title: 'Q3 Hiring', content: envelope(dated('m6', day(25))), inside: true, reminder: { mention: 'm6', date: day(25) } },
    })

    it('cancels a reminder whose date is removed', async () => {
      const { page } = saved.removed
      await employee.action('editPage', { id: page, body: 'gone' })
      await settle()
      await client.triggers.fire('extract', `reminders:${page}:later`)
      await settle()
      await Promise.all([expect(rowsOf(page)).resolves.toEqual([]), expect(pending(page)).resolves.toEqual([])])
    })

    it('holds the reminders of pages in the trash, with the pages inside', async () => {
      const { page, parent } = saved.held
      await employee.action('archivePage', { id: parent })
      await settle()
      const [rows, waiting] = await Promise.all([rowsOf(page), pending(page)])
      expect(rows.map((r) => r.timer)).toEqual([''])
      expect(waiting).toEqual([])
    })
  })

  describe('when a reminder is due', () => {
    const saved = saving({
      tells: { title: 'Hiring Plan', content: envelope(dated('m8', day(10), '10:00')), by: 'colleague', shared: true, reminder: { mention: 'm8', date: day(10), time: '10:00', by: 'colleague' } },
      noLonger: { title: 'Hiring Plan', content: envelope(dated('m7', day(10), '10:00')), by: 'colleague', shared: true, reminder: { mention: 'm7', date: day(10), time: '10:00', by: 'colleague' } },
    })

    it('tells the person who set a reminder when it is due', async () => {
      const { page } = saved.tells
      const [row] = await rowsOf(page, 'colleague')
      await client.triggers.fire('remind', row!.timer)
      await settle()
      expect(await told('colleague', page)).toEqual(['Påminnelse: Hiring Plan'])
    })

    it('does not tell a person who may no longer read the page, and drops their reminder', async () => {
      const { page } = saved.noLonger
      const timer = (await rowsOf(page, 'colleague')).find((r) => r.mention === 'm7')!.timer
      await employee.action('sharePage', { id: page, editors: [] })
      await settle()
      await client.triggers.fire('remind', timer)
      await settle()
      const [heard, rows, runs] = await Promise.all([
        told('colleague', page),
        rowsOf(page, 'colleague'),
        client.triggers.runs({ trigger: 'remind', limit: 200 }),
        expect(colleague.action('setReminder', { page, mention: 'm9', date: day(10), remind: 'on' })).rejects.toMatchObject({ status: 404 }),
      ])
      expect(heard).toEqual([])
      expect(rows).toEqual([])
      expect(runs.filter((r) => r.event.kind === 'timer' && r.event.key === timer)).toContainEqual(expect.objectContaining({ status: 'done', actor: people.colleague.id }))
    })
  })

  describe('a page restored from the trash', () => {
    let restored: Saved = { page: '', parent: '' }

    beforeAll(async () => {
      restored = await prepare({ title: 'Q3 Hiring', content: envelope(dated('m6', day(25))), inside: true, reminder: { mention: 'm6', date: day(25) } })
      await extract([restored.page])
      await employee.action('archivePage', { id: restored.parent })
      await settle()
    })

    it('brings the reminders of pages in the trash back on restore', async () => {
      const { page, parent } = restored
      await employee.action('restorePage', { id: parent })
      await settle()
      expect(await pending(page)).toEqual([expect.objectContaining({ at: `${day(25)}T09:00:00.000Z` })])
    })
  })
})
