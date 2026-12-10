import { beforeAll, describe, expect, it } from 'vitest'
import { dueAt } from '../server/reminders'
import { as, client, people, prepared, settle } from './helpers'

type Entered = { own: string }
type Listed = { reminders: { mention: string; remind: string; at: string; due: boolean; by: string | null }[] }

const employee = as('employee')
const colleague = as('colleague')

const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)
const text = (value: string) => ({ type: 'text', text: value, styles: {} })
const dated = (id: string, date: string, time = '') => ({ type: 'dateMention', props: { date, time, id } })
const person = (id: string) => ({ type: 'personMention', props: { id, label: 'Someone' } })
const envelope = (...inline: unknown[]) => ({ v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [text('Call '), ...inline], children: [] }], provenance: {} })

const upload = (content: unknown) => employee.files.upload(new Blob([JSON.stringify(content)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })

const fixtures = { dentist: '', supplier: '' }
beforeAll(async () => {
  const { own } = await employee.action<Entered>('enter', {})
  const calls = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Calls' })).id
  const [, dentist, supplier, dentistFile, supplierFile] = await Promise.all([
    employee.action('sharePage', { id: calls, editors: [people.colleague.id] }),
    employee.action<{ id: string }>('createPage', { parent: calls, title: 'Dentist' }),
    employee.action<{ id: string }>('createPage', { parent: calls, title: 'Supplier Call' }),
    upload(envelope(dated('d1', day(5), '10:00'))),
    upload(envelope(dated('d2', day(6), '15:00'), text(' with '), person(people.colleague.id))),
  ])
  await Promise.all([employee.collection('pages').update(dentist.id, { content: dentistFile }), employee.collection('pages').update(supplier.id, { content: supplierFile })])
  Object.assign(fixtures, { dentist: dentist.id, supplier: supplier.id })
  await settle()
})

const copyOf = async (page: string) => (await employee.action<{ id: string }>('duplicatePage', { id: page, title: 'Call' })).id

async function wentOff(page: string) {
  await employee.action('setReminder', { page, mention: 'd1', date: day(5), time: '10:00', remind: 'm30', zone: 'UTC' })
  const [row] = await employee.collection('reminders').list({ where: { page } })
  await client.triggers.fire('remind', row!.timer!)
  await settle()
}

async function withColleague(page: string) {
  await employee.action('setReminder', { page, mention: 'd2', date: day(6), time: '15:00', remind: 'h1', zone: 'UTC' })
  await settle()
}

describe('reminder options', () => {
  it('reminds minutes and hours before a time', () => {
    expect(new Date(dueAt({ date: '2030-05-06', time: '10:00', remind: 'm15', zone: 'UTC' })!).toISOString()).toBe('2030-05-06T09:45:00.000Z')
    expect(new Date(dueAt({ date: '2030-05-06', time: '10:00', remind: 'h2', zone: 'Europe/Berlin' })!).toISOString()).toBe('2030-05-06T06:00:00.000Z')
    expect(new Date(dueAt({ date: '2030-05-06', remind: 'h1', zone: 'UTC' })!).toISOString()).toBe('2030-05-06T08:00:00.000Z')
  })

  const goneOff = prepared(async () => {
    const page = await copyOf(fixtures.dentist)
    await wentOff(page)
    return { page }
  })

  it('[S273] keeps a reminder that went off as due, and drops it once the date is taken out', async () => {
    const { page } = goneOff
    expect((await employee.action<Listed>('reminders', { page })).reminders).toEqual([expect.objectContaining({ mention: 'd1', remind: 'm30', due: true })])
    await employee.action('editPage', { id: page, body: 'Call no date' })
    await settle()
    await client.triggers.fire('extract', `reminders:${page}:later`)
    await settle()
    expect((await employee.action<Listed>('reminders', { page })).reminders).toEqual([])
  })

  const mentioned = prepared(async () => {
    const [page, file] = await Promise.all([copyOf(fixtures.supplier), upload(envelope(dated('d2', day(6), '15:00')))])
    await withColleague(page)
    return { page, file }
  })

  it('[S274] reminds the people mentioned in the block of the date too, and stops reminding the people taken out of it', async () => {
    const { page, file } = mentioned
    const [before] = await Promise.all([colleague.action<Listed>('reminders', { page }), employee.collection('pages').update(page, { content: file })])
    expect(before.reminders).toEqual([expect.objectContaining({ mention: 'd2', remind: 'h1', by: people.employee.id, at: `${day(6)}T14:00:00.000Z` })])
    await settle()
    await client.triggers.fire('extract', `extract:${page}`)
    await settle()
    expect((await colleague.action<Listed>('reminders', { page })).reminders).toEqual([])
  })
})
