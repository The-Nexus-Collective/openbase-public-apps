import { describe, expect, it } from 'vitest'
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

async function save(page: string, content: unknown, by: Persona = 'employee') {
  const file = await clients[by].files.upload(new Blob([JSON.stringify(content)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })
  await clients[by].collection('pages').update(page, { content: file })
  await settle()
  await client.triggers.fire('extract', `extract:${page}`)
  await settle()
}

async function pageOf(title: string, opts: { editors?: string[]; parent?: string; by?: Persona } = {}) {
  const by = clients[opts.by ?? 'employee']
  const parent = opts.parent ?? (await by.action<Entered>('enter', {})).own
  const made = await by.action<{ id: string }>('createPage', { parent, title })
  if (opts.editors) await by.action('sharePage', { id: made.id, editors: opts.editors })
  await settle()
  return made.id
}

const remind = (page: string, mention: string, date: string, remind: string, opts: { time?: string; zone?: string; by?: Persona } = {}) =>
  clients[opts.by ?? 'employee'].action('setReminder', { page, mention, date, time: opts.time ?? '', remind, zone: opts.zone ?? 'UTC' })

const rowsOf = (page: string, by: Persona = 'employee') => clients[by].collection('reminders').list({ where: { page } })

async function pending(page: string) {
  const runs = await client.triggers.runs({ trigger: 'remind', limit: 200 })
  return runs.filter((r) => r.status === 'pending' && r.event.kind === 'timer' && r.event.key.startsWith(`remind:${page}:`)).map((r) => ({ key: r.event.kind === 'timer' ? r.event.key : '', at: r.runAt, actor: r.actor }))
}

async function fire(page: string, mention: string, by: Persona = 'employee') {
  const row = (await rowsOf(page, by)).find((r) => r.mention === mention)
  if (!row?.timer) throw new Error(`no timer for ${mention}`)
  await client.triggers.fire('remind', row.timer)
  await settle()
}

async function told(persona: Persona, page: string) {
  const { items } = await inbox(persona).notifications.list({ limit: 100 })
  return items.filter((n) => n.path === `/pages/${page}`).map((n) => n.title)
}

describe('reminders on dates mentioned on a page', () => {
  it('schedules a reminder the person sets, moves it with the date saved on the page and tells them when due', async () => {
    const page = await pageOf('Budget Review')
    const first = day(40)
    await save(page, envelope(dated('m1', first, '14:30')))
    await remind(page, 'm1', first, 'on', { time: '14:30' })
    expect(await rowsOf(page)).toEqual([expect.objectContaining({ mention: 'm1', person: people.employee.id, remind: 'on', at: `${first}T14:30:00.000Z` })])
    expect(await pending(page)).toEqual([expect.objectContaining({ at: `${first}T14:30:00.000Z`, actor: people.employee.id })])
    expect((await employee.action<{ reminders: unknown[] }>('reminders', { page })).reminders).toEqual([{ mention: 'm1', remind: 'on', at: `${first}T14:30:00.000Z` }])

    const later = day(60)
    await save(page, envelope(dated('m1', later)))
    expect((await rowsOf(page)).map((r) => [r.at, r.block, r.seen])).toEqual([[`${later}T09:00:00.000Z`, 'b1', true]])
    expect((await pending(page)).map((p) => p.at)).toEqual([`${later}T09:00:00.000Z`])

    await remind(page, 'm1', later, 'before7')
    expect((await pending(page)).map((p) => p.at)).toEqual([`${day(53)}T09:00:00.000Z`])
    await save(page, envelope({ type: 'dateMention', props: { date: later, time: '', id: 'm1', end: day(62), format: 'full' } }))
    expect((await pending(page)).map((p) => p.at)).toEqual([`${day(53)}T09:00:00.000Z`])
    await remind(page, 'm1', later, 'before2')
    expect((await pending(page)).map((p) => p.at)).toEqual([`${day(58)}T09:00:00.000Z`])
    await remind(page, 'm1', later, 'before')
    expect((await pending(page)).map((p) => p.at)).toEqual([`${day(59)}T09:00:00.000Z`])

    await fire(page, 'm1')
    expect(await told('employee', page)).toEqual(['Przypomnienie: Budget Review'])
    expect(await rowsOf(page)).toEqual([])
  })

  it('never makes a reminder from saved content, and keeps one set by someone else whoever saves next', async () => {
    const page = await pageOf('Offsite', { editors: [people.colleague.id] })
    await save(page, envelope(dated('m2', day(30))), 'colleague')
    await save(page, envelope(dated('m2', day(30)), text(' and more')))
    expect(await rowsOf(page)).toEqual([])
    expect(await pending(page)).toEqual([])

    await remind(page, 'm2', day(30), 'on', { by: 'colleague' })
    await save(page, envelope(dated('m2', day(30)), text(' and even more')))
    expect((await rowsOf(page, 'colleague')).map((r) => r.person)).toEqual([people.colleague.id])
    expect(await pending(page)).toHaveLength(1)
    await expect(remind(page, 'm3', day(-2), 'on')).rejects.toMatchObject({ status: 409 })
  })

  it('cancels a reminder turned off or whose date is removed, but not one set before its date was saved', async () => {
    const page = await pageOf('Launch Plan')
    await remind(page, 'm4', day(20), 'on')
    await save(page, envelope(text('nothing yet')))
    expect(await rowsOf(page)).toHaveLength(1)

    await save(page, envelope(dated('m4', day(20))))
    await save(page, envelope(text('gone')))
    expect(await rowsOf(page)).toEqual([])
    expect(await pending(page)).toEqual([])

    await save(page, envelope(dated('m5', day(20))))
    await remind(page, 'm5', day(20), 'on')
    await remind(page, 'm5', day(20), '')
    expect(await rowsOf(page)).toEqual([])
    expect(await pending(page)).toEqual([])
  })

  it('holds the reminders of pages in the trash, with the pages inside, and brings them back on restore', async () => {
    const parent = await pageOf('Q3 Plans')
    const page = await pageOf('Q3 Hiring', { parent })
    await save(page, envelope(dated('m6', day(25))))
    await remind(page, 'm6', day(25), 'on')

    await employee.action('archivePage', { id: parent })
    await settle()
    expect((await rowsOf(page)).map((r) => r.timer)).toEqual([''])
    expect(await pending(page)).toEqual([])

    await employee.action('restorePage', { id: parent })
    await settle()
    expect(await pending(page)).toEqual([expect.objectContaining({ at: `${day(25)}T09:00:00.000Z` })])
  })

  it('does not tell a person who may no longer read the page, and drops their reminder', async () => {
    const page = await pageOf('Hiring Plan', { editors: [people.colleague.id] })
    await save(page, envelope(dated('m7', day(10), '10:00'), dated('m8', day(10), '10:00')), 'colleague')
    await remind(page, 'm7', day(10), 'on', { time: '10:00', by: 'colleague' })
    await remind(page, 'm8', day(10), 'on', { time: '10:00', by: 'colleague' })
    await fire(page, 'm8', 'colleague')
    expect(await told('colleague', page)).toEqual(['Påminnelse: Hiring Plan'])

    const timer = (await rowsOf(page, 'colleague'))[0]!.timer
    await employee.action('sharePage', { id: page, editors: [] })
    await settle()
    await client.triggers.fire('remind', timer)
    await settle()
    expect(await told('colleague', page)).toEqual([])
    expect(await rowsOf(page, 'colleague')).toEqual([])
    expect(await client.triggers.runs({ trigger: 'remind', limit: 5 })).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'done', actor: people.colleague.id })]))
    await expect(colleague.action('setReminder', { page, mention: 'm9', date: day(10), remind: 'on' })).rejects.toMatchObject({ status: 404 })
  })

  it('refuses a person more than 200 waiting reminders across the workspace', { timeout: 180_000 }, async () => {
    const pages = [await pageOf('Many Dates A', { by: 'member' }), await pageOf('Many Dates B', { by: 'member' })]
    const set = (i: number, remindIt: string) => remind(pages[i % 2]!, `n${i}`, day(5), remindIt, { by: 'member' })
    for (let i = 0; i < 200; i += 40) await Promise.all(Array.from({ length: 40 }, (_, k) => set(i + k, 'on')))
    await expect(set(200, 'on')).rejects.toMatchObject({ status: 409, message: 'You have 200 reminders waiting; remove some to set another' })
    await set(0, '')
    await set(200, 'on')
    for (let i = 0; i <= 200; i += 40) await Promise.all(Array.from({ length: Math.min(40, 201 - i) }, (_, k) => set(i + k, '')))
    expect(await member.collection('reminders').list({ limit: 10 })).toEqual([])
  })
})
