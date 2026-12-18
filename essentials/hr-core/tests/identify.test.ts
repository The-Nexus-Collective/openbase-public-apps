import { beforeAll, describe, expect, it } from 'vitest'
import { as, day, hire, hr, people, settle, unique, type Hired } from './helpers'

type Answer = { items: { key: string; found: string; employment?: string }[]; birthDates: boolean }
const identify = (list: Record<string, string>[], client = hr) => client.action<Answer>('identifyEmployments', { people: list })
const found = (a: Answer) => Object.fromEntries(a.items.map((i) => [i.key, i.employment ?? i.found]))

let jurgen: Hired
const number = `P-${Date.now().toString(36)}`
const email = `${unique('juergen').replace(/\s/g, '.')}@example.com`.toLowerCase()

beforeAll(async () => {
  jurgen = await hire({ firstName: 'Jürgen', lastName: 'Müller', personnelNumber: number, workEmail: email, startDate: day(-100) })
  const twins = [await hire({ firstName: 'Kim', lastName: 'Lager', startDate: day(-90) }), await hire({ firstName: 'Kim', lastName: 'Lager', startDate: day(-80) })]
  await hr.action('savePersonalDetails', { employee: jurgen.employee, dateOfBirth: '1980-02-03' })
  for (const t of twins) await hr.action('savePersonalDetails', { employee: t.employee, dateOfBirth: '1991-04-05' })
}, 60_000)

describe('identify: the employment a file names, never a value', () => {
  it('[S318] finds people by personnel number and by work email', async () => {
    const a = await identify([{ key: 'n', personnelNumber: number }, { key: 'e', workEmail: email.toUpperCase() }, { key: 'x', personnelNumber: 'nobody-0' }])
    expect(found(a)).toEqual({ n: jurgen.id, e: jurgen.id, x: 'none' })
  })

  it('[S318] finds a person without number or email by first name, last name and date of birth, ignoring case and accents', async () => {
    const a = await identify([
      { key: 'cols', firstName: 'JURGEN', lastName: 'muller', dateOfBirth: '1980-02-03' },
      { key: 'last-first', name: 'Müller, Jürgen', dateOfBirth: '1980-02-03' },
      { key: 'first-last', name: '  jürgen  MÜLLER ', dateOfBirth: '1980-02-03' },
    ])
    expect(found(a)).toEqual({ cols: jurgen.id, 'last-first': jurgen.id, 'first-last': jurgen.id })
    expect(a.birthDates).toBe(true)
    expect(JSON.stringify(a)).not.toContain('1980')
  })

  it('[S318] a name without a date of birth, another date or one name only finds nobody; two people of one name and date are several', async () => {
    const a = await identify([
      { key: 'no-date', firstName: 'Jürgen', lastName: 'Müller' },
      { key: 'other-date', firstName: 'Jürgen', lastName: 'Müller', dateOfBirth: '1980-02-04' },
      { key: 'one-name', name: 'Müller', dateOfBirth: '1980-02-03' },
      { key: 'twins', firstName: 'Kim', lastName: 'Lager', dateOfBirth: '1991-04-05' },
    ])
    expect(found(a)).toEqual({ 'no-date': 'none', 'other-date': 'none', 'one-name': 'none', twins: 'several' })
  })

  it('[S318] an HR team without the personal-details right finds nobody by date of birth and is told so', async () => {
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Lager'), people: [people.member.id], everywhere: true, personalDetails: false })
    try {
      await settle()
      const a = await identify([{ key: 'cols', firstName: 'Jürgen', lastName: 'Müller', dateOfBirth: '1980-02-03' }], as('member'))
      expect(a).toEqual({ items: [{ key: 'cols', found: 'none' }], birthDates: false })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })
})
