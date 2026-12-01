import { beforeAll, describe, expect, it } from 'vitest'
import { addMonths } from '../shared/dates'
import { dueOccurrence, nextOccurrence, sameDayIn } from '../shared/reminders'
import { as, day, hire, hr, people, personOf, settle, today, unique, type Hired } from './helpers'

type Reminder = { id: string; doneOn: string | null; yearly: boolean }
type Listed = { reminders: { id: string; everyone: boolean; next: { date: string } | null }[]; automatic: { kind: string }[] }

const manager = as('manager')
const member = as('member')

let boss: Hired

beforeAll(async () => {
  boss = await personOf('manager')
})

const toldAbout = async (client: typeof hr, employee: string, text: string) =>
  (await client.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === employee && n.title.includes(text))

describe('reminders', () => {
  it('[S88] a reminder goes once to whom HR chose, on its day before or after a date, and every year for anniversaries', async () => {
    expect(dueOccurrence({ base: '2026-03-10', yearly: false, daysBefore: 3 }, '2026-03-07')).toMatchObject({ date: '2026-03-10', sendOn: '2026-03-07' })
    expect(dueOccurrence({ base: '2026-03-10', yearly: false, daysBefore: 3 }, '2026-03-06')).toBeNull()
    expect(dueOccurrence({ base: '2026-03-10', yearly: false, daysBefore: 3 }, '2026-03-11')).toBeNull()
    expect(dueOccurrence({ base: '2026-03-10', yearly: false, daysBefore: -2 }, '2026-03-15')).toMatchObject({ sendOn: '2026-03-12' })
    expect(dueOccurrence({ base: '2020-06-01', yearly: true, daysBefore: 7, anniversary: true }, '2026-05-25')).toMatchObject({ date: '2026-06-01', years: 6 })
    expect(dueOccurrence({ base: '2026-06-01', yearly: true, daysBefore: 0, anniversary: true }, '2026-06-01')).toBeNull()
    expect(nextOccurrence({ base: '2026-06-01', yearly: true, daysBefore: 0, anniversary: true }, '2026-05-01')).toMatchObject({ date: '2027-06-01', years: 1 })
    expect(sameDayIn('2000-02-29', 2027)).toBe('2027-02-28')

    const made = await hire({ firstName: 'Rhea', lastName: unique('Remind'), startDate: day(-100), manager: boss.employee })
    const title = unique('Verlängerung vorbereiten')
    const r = await hr.action<Reminder>('saveReminder', { employee: made.employee, title, about: 'date', date: day(2), daysBefore: 2, toHr: true, toManager: true })
    await hr.triggers.fire('daily')
    await settle()
    expect((await toldAbout(manager, made.employee, title)).length).toBe(1)
    expect((await toldAbout(hr, made.employee, title)).length).toBe(1)
    await hr.triggers.fire('daily')
    await settle()
    expect((await toldAbout(manager, made.employee, title)).length).toBe(1)
    const listed = await hr.action<Listed>('listReminders', { employee: made.employee })
    expect(listed.reminders.map((x) => x.id)).toContain(r.id)
    expect((await hr.action<Reminder>('saveReminder', { reminder: r.id, done: true })).doneOn).toBe(today)
    await expect(hr.action('saveReminder', { employee: made.employee, title: 'Nobody', about: 'start', toHr: false })).rejects.toMatchObject({ status: 400 })
    await hr.action('deleteReminder', { reminder: r.id })
  })

  it('[S89][S132] reminders about a birthday or a work permit stay with HR that has the personal-details right', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Erinnerung GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Erinnerung'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const made = await hire({ firstName: 'Bea', lastName: unique('Birthday'), legalEntity: entity.id, startDate: day(-200), manager: boss.employee })
      const soon = day(3).slice(5) === '02-29' ? day(4) : day(3)
      await hr.action('savePersonalDetails', { employee: made.employee, dateOfBirth: `1990-${soon.slice(5)}` })
      await settle()
      await expect(member.action('saveReminder', { employee: made.employee, title: 'Cake', about: 'birthday', daysBefore: 3 })).rejects.toMatchObject({ status: 403 })
      const own = await member.action<Reminder>('saveReminder', { employee: made.employee, title: unique('Welcome lunch'), about: 'start', daysBefore: -100 })
      expect(own.yearly).toBe(false)
      const cake = unique('Kuchen')
      const birthday = await hr.action<Reminder>('saveReminder', { employee: made.employee, title: cake, about: 'birthday', daysBefore: 3, toHr: true, toManager: true })
      expect(birthday.yearly).toBe(true)
      expect(await member.collection('reminders').get(birthday.id)).toBeNull()
      const seen = await member.action<Listed>('listReminders', { employee: made.employee })
      expect(seen.reminders.map((x) => x.id)).toEqual([own.id])
      await hr.triggers.fire('daily')
      await settle()
      // The person has not shared their birthday: HR hears of it, the manager does not.
      expect((await toldAbout(hr, made.employee, cake)).length).toBe(1)
      expect((await toldAbout(manager, made.employee, cake)).length).toBe(0)
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S90] HR of the whole company sets up reminders for everyone, e.g. on each work anniversary', async () => {
    await expect(member.action('saveReminder', { title: 'Everyone', about: 'anniversary', toManager: true })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveReminder', { title: 'Everyone', about: 'date', date: day(1), toHr: true })).rejects.toMatchObject({ status: 400 })
    const made = await hire({ firstName: 'Jo', lastName: unique('Jubilar'), startDate: addMonths(today, -36), manager: boss.employee })
    const gift = unique('Geschenk')
    const rule = await hr.action<Reminder>('saveReminder', { title: gift, about: 'anniversary', daysBefore: 0, toHr: false, toManager: true })
    try {
      const listed = await hr.action<Listed>('listReminders', { employee: made.employee })
      expect(listed.reminders.find((x) => x.id === rule.id)).toMatchObject({ everyone: true })
      await hr.triggers.fire('daily')
      await settle()
      const told = await toldAbout(manager, made.employee, gift)
      expect(told.length).toBe(1)
      expect(told[0]?.title).toContain('3')
    } finally {
      await hr.action('deleteReminder', { reminder: rule.id })
    }
  })
})
