import { describe, expect, it } from 'vitest'
import { dueAt } from '../server/reminders'
import { as, client, people, settle } from './helpers'

type Entered = { own: string }
type Listed = { reminders: { mention: string; remind: string; at: string; due: boolean; by: string | null }[] }

const employee = as('employee')
const colleague = as('colleague')

const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)
const text = (value: string) => ({ type: 'text', text: value, styles: {} })
const dated = (id: string, date: string, time = '') => ({ type: 'dateMention', props: { date, time, id } })
const person = (id: string) => ({ type: 'personMention', props: { id, label: 'Someone' } })
const envelope = (...inline: unknown[]) => ({ v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [text('Call '), ...inline], children: [] }], provenance: {} })

async function save(page: string, content: unknown) {
  const file = await employee.files.upload(new Blob([JSON.stringify(content)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })
  await employee.collection('pages').update(page, { content: file })
  await settle()
  await client.triggers.fire('extract', `extract:${page}`)
  await settle()
}

async function sharedPage(title: string) {
  const { own } = await employee.action<Entered>('enter', {})
  const page = (await employee.action<{ id: string }>('createPage', { parent: own, title })).id
  await employee.action('sharePage', { id: page, editors: [people.colleague.id] })
  await settle()
  return page
}

describe('reminder options', () => {
  it('reminds minutes and hours before a time', () => {
    expect(new Date(dueAt({ date: '2030-05-06', time: '10:00', remind: 'm15', zone: 'UTC' })!).toISOString()).toBe('2030-05-06T09:45:00.000Z')
    expect(new Date(dueAt({ date: '2030-05-06', time: '10:00', remind: 'h2', zone: 'Europe/Berlin' })!).toISOString()).toBe('2030-05-06T06:00:00.000Z')
    expect(new Date(dueAt({ date: '2030-05-06', remind: 'h1', zone: 'UTC' })!).toISOString()).toBe('2030-05-06T08:00:00.000Z')
  })

  it('[S273] keeps a reminder that went off as due until the date is taken out', async () => {
    const page = await sharedPage('Dentist')
    await save(page, envelope(dated('d1', day(5), '10:00')))
    await employee.action('setReminder', { page, mention: 'd1', date: day(5), time: '10:00', remind: 'm30', zone: 'UTC' })
    const [row] = await employee.collection('reminders').list({ where: { page } })
    await client.triggers.fire('remind', row!.timer!)
    await settle()
    expect((await employee.action<Listed>('reminders', { page })).reminders).toEqual([expect.objectContaining({ mention: 'd1', remind: 'm30', due: true })])
    await save(page, envelope(text('no date')))
    expect((await employee.action<Listed>('reminders', { page })).reminders).toEqual([])
  })

  it('[S274] reminds the people mentioned in the block of the date too, until they are taken out of it', async () => {
    const page = await sharedPage('Supplier Call')
    await save(page, envelope(dated('d2', day(6), '15:00'), text(' with '), person(people.colleague.id)))
    await employee.action('setReminder', { page, mention: 'd2', date: day(6), time: '15:00', remind: 'h1', zone: 'UTC' })
    await save(page, envelope(dated('d2', day(6), '15:00'), text(' with '), person(people.colleague.id), text('.')))
    expect((await colleague.action<Listed>('reminders', { page })).reminders).toEqual([expect.objectContaining({ mention: 'd2', remind: 'h1', by: people.employee.id, at: `${day(6)}T14:00:00.000Z` })])
    await save(page, envelope(dated('d2', day(6), '15:00')))
    expect((await colleague.action<Listed>('reminders', { page })).reminders).toEqual([])
  })
})
