import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, day, hr, people, personOf, settle, unique, week, type Hired } from './helpers'
import { DEFAULT_MIN_GROUP, payByGender, suppress, type Counts, type Row } from '../shared/gender-figures'

const eur = (amount: string) => ({ amount, currency: 'EUR' })
const member = as('member')
const lead = as('manager')

type Figures = {
  id: string
  measure: string
  dimension: string
  group: string
  headcount: number | null
  female: number | null
  male: number | null
  diverse: number | null
  notStated: number | null
  currency: string | null
  meanFemale: { amount: string } | null
  meanMale: { amount: string } | null
  medianFemale: { amount: string } | null
  medianMale: { amount: string } | null
  meanGap: number | null
  medianGap: number | null
  paidFemale: number | null
  paidMale: number | null
}

/**
 * A team of its own in a legal entity of its own, everyone reporting to the
 * manager persona, with genders, full-time working time from a template
 * given at the hire and, if given, a monthly pay per person. HR Core's
 * upkeep after each hire runs while the next people are hired, as when HR
 * enters a team, and has settled before the team is counted.
 */
async function team(genders: string[], pay: (i: number, gender: string) => string | null = () => null, payForManagers: 'none' | 'chain' = 'none') {
  const [entity, unit, fullTime, boss] = await Promise.all([
    hr.action<{ id: string }>('saveLegalEntity', { name: unique('Zahlen GmbH'), currency: 'EUR', payForManagers }),
    hr.action<{ id: string }>('saveTeam', { name: unique('Zählteam') }),
    hr.action<{ id: string }>('saveTemplate', { name: unique('Vollzeit'), kind: 'fixed', ...week(8) }),
    personOf('manager'),
  ])
  await Promise.all(
    genders.map(async (gender, i) => {
      const made = await hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Person', lastName: unique('Zahl'), legalEntity: entity.id, team: unit.id, manager: boss.employee, startDate: day(-200), template: fullTime.id })
      const amount = pay(i, gender)
      await Promise.all([
        gender !== 'none' ? hr.action('savePersonalDetails', { employee: made.employee, gender }) : null,
        amount ? hr.action('setPay', { employment: made.id, validFrom: day(-200), amount: eur(amount), interval: 'month', paymentsPerYear: 12 }) : null,
      ])
    }),
  )
  return { entity: entity.id, team: unit.id }
}

const FIELDS = ['headcount', 'female', 'male', 'diverse', 'notStated', 'currency', 'paidFemale', 'paidMale', 'meanFemale', 'medianFemale', 'meanMale', 'medianMale', 'meanGap', 'medianGap'] as const
/** Rows as read, an empty field as null. */
const rowsOf = async (client: typeof hr, team: string) =>
  (await client.collection('genderFigures').list({ where: { team }, limit: 50 })).map((r) => ({ ...Object.fromEntries(FIELDS.map((k) => [k, null])), ...r }) as unknown as Figures)
const headcountOf = async (client: typeof hr, team: string) => (await rowsOf(client, team)).find((r) => r.measure === 'headcount') ?? null

const repeat = (n: number, gender: string) => Array.from({ length: n }, () => gender)

const countAt = async (minGroupSize: number) => {
  await hr.action('saveFigureSettings', { minGroupSize })
}

const monthly = ['3000', '3200', '3400']
type Team = Awaited<ReturnType<typeof team>>
let teams: { small: Team; same: Team; hidden: Team; paid: Team; diversePaid: Team }

describe('figures by gender', () => {
  beforeAll(async () => {
    await hr.action('saveFigureSettings', { minGroupSize: 3 })
    const [small, same, hidden, paid, diversePaid] = await Promise.all([
      team([...repeat(2, 'female'), 'male']),
      team(repeat(3, 'female')),
      team([...repeat(3, 'female'), ...repeat(4, 'male'), 'diverse']),
      team([...repeat(3, 'female'), ...repeat(3, 'male')], (i, gender) => (gender === 'female' ? monthly[i]! : String(Number(monthly[i - 3]!) + 400))),
      team([...repeat(3, 'female'), ...repeat(3, 'male'), 'diverse'], () => '4000', 'chain'),
      team(['female', 'male']),
      team(['female', 'male']),
    ])
    teams = { small, same, hidden, paid, diversePaid }
    await settle()
  })

  afterAll(async () => {
    await hr.action('saveFigureSettings', { minGroupSize: DEFAULT_MIN_GROUP })
  })

  it('[S190] HR Core counts a team by gender once a day; HR and the manager above everyone read the counts, a member does not', async () => {
    const t = teams.paid
    expect(await headcountOf(hr, t.team)).toBeNull()
    await hr.triggers.fire('daily')
    await settle()
    const row = await headcountOf(hr, t.team)
    expect(row).toMatchObject({ dimension: 'team', headcount: 6, female: 3, male: 3, diverse: null, notStated: null })
    expect(await headcountOf(lead, t.team)).toMatchObject({ female: 3, male: 3 })
    expect(await headcountOf(member, t.team)).toBeNull()
    // No person's gender leaves HR Core: the rows hold counts, and a member reads no personal details.
    expect(Object.keys(row!)).not.toContain('employee')
    expect(await member.collection('personalDetails').list({ limit: 5 })).toEqual([])
  })

  it('[S191] a group below the minimum shows nothing by gender, and neither does a group of one gender', async () => {
    const { small, same } = teams
    await countAt(3)
    expect(await headcountOf(hr, small.team)).toMatchObject({ headcount: 3, female: null, male: null, diverse: null, notStated: null })
    expect(await headcountOf(hr, same.team)).toMatchObject({ headcount: 3, female: null, male: null, diverse: null, notStated: null })
  })

  it('[S192] a hidden count takes a second one with it, so the headcount gives nothing away', async () => {
    const t = teams.hidden
    await countAt(3)
    expect(await headcountOf(hr, t.team)).toMatchObject({ headcount: 8, female: null, male: 4, diverse: null, notStated: null })
  })

  it('[S193] HR of the workspace sets the minimum group size; a member may not, and it stays within 3 to 50', async () => {
    const t = teams.same
    await countAt(DEFAULT_MIN_GROUP)
    expect(await headcountOf(hr, t.team)).toMatchObject({ minimum: DEFAULT_MIN_GROUP, female: null, male: null } as Partial<Figures>)
    await expect(member.action('saveFigureSettings', { minGroupSize: 3 })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveFigureSettings', { minGroupSize: 2 })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveFigureSettings', { minGroupSize: 51 })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveFigureSettings', { minGroupSize: 3 })
    expect(await headcountOf(hr, t.team)).toMatchObject({ minimum: 3 } as Partial<Figures>)
    expect(suppress([{ id: 'team:t', dimension: 'team', counts: { female: 4, male: 4, diverse: 0, notStated: 0 } }], 3).get('team:t')).toEqual({ female: 4, male: 4, diverse: null, notStated: null })
    await hr.action('saveFigureSettings', { minGroupSize: DEFAULT_MIN_GROUP })
    expect(await headcountOf(hr, t.team)).toMatchObject({ minimum: DEFAULT_MIN_GROUP, female: null, male: null } as Partial<Figures>)
  })

  it('[S194] the pay gap: mean and median full-time pay of women and men per currency, for those who read every pay counted', async () => {
    const t = teams.paid
    await countAt(3)
    const pay = (await rowsOf(hr, t.team)).find((r) => r.measure === 'pay')
    expect(pay).toMatchObject({
      currency: 'EUR',
      paidFemale: 3,
      paidMale: 3,
      meanFemale: eur('38400.00'),
      meanMale: eur('43200.00'),
      medianFemale: eur('38400.00'),
      medianMale: eur('43200.00'),
      meanGap: 11.1,
      medianGap: 11.1,
    })
    // The manager reads the counts of the team, but no pay: the legal entity keeps pay from managers.
    const theirs = await rowsOf(lead, t.team)
    expect(theirs.map((r) => r.measure)).toEqual(['headcount'])
  })

  it('[S195] pay by gender stays empty where a gender paid in that currency is below the minimum', async () => {
    const t = teams.diversePaid
    await countAt(3)
    const pay = (await rowsOf(hr, t.team)).find((r) => r.measure === 'pay')
    expect(pay).toMatchObject({ currency: 'EUR', paidFemale: null, paidMale: null, meanFemale: null, meanMale: null, meanGap: null, medianGap: null })
    // With the whole chain, the manager reads every pay counted, and so the (empty) pay row.
    expect((await rowsOf(lead, t.team)).map((r) => r.measure).sort()).toEqual(['headcount', 'pay'])
  })

  it('[S196] people who share their birthday reach other apps as day and month only (birthday@1)', async () => {
    const me = await personOf('colleague')
    await as('colleague').action('savePersonalDetails', { employee: me.employee, dateOfBirth: '1991-04-09', shareBirthday: true })
    await settle()
    const [shared] = await member.collection('birthdays').list({ where: { person: people.colleague.id }, limit: 1 })
    expect(shared).toMatchObject({ person: people.colleague.id, monthDay: '04-09' })
    expect(JSON.stringify(shared)).not.toContain('1991')
    await as('colleague').action('savePersonalDetails', { employee: me.employee, shareBirthday: false })
    await settle()
    expect(await member.collection('birthdays').list({ where: { person: people.colleague.id }, limit: 1 })).toEqual([])
  })
})

describe('hiding counts', () => {
  const counts = (female: number, male: number, diverse = 0, notStated = 0): Counts => ({ female, male, diverse, notStated })

  it('[S197] across groups: one hidden count of a gender would be the company’s count minus the others’, so a second group hides it too', () => {
    const rows: Row[] = [
      { id: 'company', dimension: 'company', counts: counts(28, 28, 2) },
      { id: 'team:a', dimension: 'team', counts: counts(10, 10, 2) },
      { id: 'team:b', dimension: 'team', counts: counts(9, 8) },
      { id: 'team:c', dimension: 'team', counts: counts(9, 10) },
    ]
    const shown = suppress(rows, 5)
    const isHidden = (id: string, g: keyof Counts) => shown.get(id)![g] === null
    const keys = ['female', 'male', 'diverse', 'notStated'] as const
    for (const row of rows) {
      // Whatever is shown is a true count of at least the minimum.
      for (const g of keys) if (!isHidden(row.id, g)) expect(shown.get(row.id)![g]).toBe(row.counts[g])
      for (const g of keys) if (!isHidden(row.id, g)) expect(row.counts[g]).toBeGreaterThanOrEqual(5)
      // Never exactly one hidden count that is not zero: the headcount would give it away.
      expect(keys.filter((g) => isHidden(row.id, g) && row.counts[g] > 0).length).not.toBe(1)
    }
    for (const g of keys) {
      if (isHidden('company', g)) continue
      // Nor exactly one team hiding a gender the company shows.
      expect(['team:a', 'team:b', 'team:c'].filter((id) => isHidden(id, g) && rows.find((r) => r.id === id)!.counts[g] > 0).length).not.toBe(1)
    }
    expect(isHidden('team:a', 'diverse')).toBe(true)
    expect(isHidden('company', 'diverse')).toBe(true)
    expect(keys.some((g) => !isHidden('company', g))).toBe(true)
  })

  it('[S198] pay of a gender is never shown where another gender paid is hidden', () => {
    const values = [...repeat(5, 'female'), ...repeat(5, 'male')].map((gender, i) => ({ gender: gender as 'female' | 'male', currency: 'EUR', amount: 40000 + i * 1000 }))
    expect(payByGender(values, { female: 5, male: 5, diverse: null, notStated: null }, 5)[0]).toMatchObject({ meanFemale: '42000.00', meanMale: '47000.00', meanGap: 10.6 })
    expect(payByGender([...values, { gender: 'diverse', currency: 'EUR', amount: 50000 }], { female: 5, male: 5, diverse: null, notStated: null }, 5)[0]).toMatchObject({
      meanFemale: null,
      meanMale: null,
      meanGap: null,
    })
  })
})
