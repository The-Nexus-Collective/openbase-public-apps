import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { as, day, hire, hr, people, settle, unique } from './helpers'

type Money = { amount: string; currency: string }
type Written = { id: string; repeated: boolean }
type Job = { id: string; name: string; family: string | null; level: string | null }

const eur = (amount: string): Money => ({ amount, currency: 'EUR' })
const member = as('member')
const caller = createTestClient(app, { app: 'caller' })
const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

/** A small catalog of its own: a family, a track with two levels and a job at each level. */
async function catalog() {
  const family = await hr.action<{ id: string; name: string }>('saveJobFamily', { name: unique('Engineering') })
  const track = unique('Specialist')
  const junior = await hr.action<{ id: string }>('saveJobLevel', { track, name: 'Junior', rank: 1, grade: 'G5' })
  const senior = await hr.action<{ id: string }>('saveJobLevel', { track, name: 'Senior', rank: 3, grade: 'G7' })
  const engineer = await hr.action<Job>('saveJobTitle', { name: unique('Software Engineer'), family: family.id, level: junior.id })
  const lead = await hr.action<Job>('saveJobTitle', { name: unique('Senior Software Engineer'), family: family.id, level: senior.id })
  return { family, track, junior, senior, engineer, lead }
}

describe('the job catalog (Compensation C2)', () => {
  it('[S296] HR keeps job families, career tracks with levels in order and a grade per level; a job title of the list is a job of the catalog', async () => {
    const { family, track, junior, engineer } = await catalog()
    expect(engineer).toMatchObject({ family: family.id, level: junior.id })
    expect(Object.keys(CONTRACTS['job@1'].fields)).toEqual(['name', 'family', 'level'])
    expect(CONTRACTS['job@1'].fields.level).toEqual({ type: 'ref', ref: 'job-level@1' })
    expect(Object.keys(CONTRACTS['job-level@1'].fields)).toEqual(['track', 'name', 'rank', 'grade'])
    const data = await member.action<{ jobTitles: Job[]; jobFamilies: { id: string; name: string }[]; jobLevels: { id: string; track: string; rank: number; grade: string | null }[] }>('orgData', {})
    expect(data.jobTitles.find((j) => j.id === engineer.id)).toMatchObject({ family: family.id, level: junior.id })
    expect(data.jobLevels.filter((l) => l.track === track).map((l) => [l.rank, l.grade])).toEqual(expect.arrayContaining([[1, 'G5'], [3, 'G7']]))
    await expect(member.action('saveJobFamily', { name: unique('Sales') })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveJobFamily', { name: family.name })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('saveJobLevel', { track, name: 'Junior', rank: 2 })).rejects.toMatchObject({ status: 409 })
  })

  it('[S297] an org entry whose title is one of the list names its job, and the employment shows it once in effect', async () => {
    const { engineer, lead } = await catalog()
    const made = await hire({ firstName: 'Jana', lastName: unique('Job'), startDate: day(-100), jobTitle: engineer.name })
    expect((await hr.collection('employments').get(made.id))?.job).toBe(engineer.id)
    const promoted = await hr.action<{ id: string; job: string | null }>('assign', { employment: made.id, validFrom: day(-10), jobTitle: lead.name })
    expect(promoted.job).toBe(lead.id)
    await settle()
    expect((await hr.collection('employments').get(made.id))?.job).toBe(lead.id)
  })

  it('[S297] another value changed alone keeps the job of the day; a free-text title names none', async () => {
    const { lead } = await catalog()
    const made = await hire({ firstName: 'Jens', lastName: unique('Job'), startDate: day(-100), jobTitle: lead.name })
    const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Plattform') })
    const moved = await hr.action<{ job: string | null }>('assign', { employment: made.id, validFrom: day(-10), team: team.id })
    expect(moved.job).toBe(lead.id)
    const free = await hr.action<{ job: string | null; jobTitle: string }>('assign', { employment: made.id, validFrom: day(-5), jobTitle: unique('Freie Rolle') })
    expect(free.job ?? null).toBeNull()
  })

  it('[S297] a title typed before it was in the list names its job once HR adds it, without a change of terms', async () => {
    const typed = unique('Data Engineer')
    const early = await hire({ firstName: 'Tim', lastName: unique('Typed'), startDate: day(-30), jobTitle: typed })
    expect((await hr.collection('employments').get(early.id))?.job ?? null).toBeNull()
    const added = await hr.action<{ id: string }>('saveJobTitle', { name: typed })
    expect((await hr.collection('employments').get(early.id))?.job).toBe(added.id)
    const [entry] = await hr.collection('orgAssignments').list({ where: { employment: early.id }, limit: 1 })
    expect(entry?.job).toBe(added.id)
    expect(await hr.collection('termChanges').list({ where: { employment: early.id } })).toEqual([])
  })

  it('[S298] a renamed family or level shows on its jobs; one still named by a job title is not deleted, an unused one is', async () => {
    const { family, track, junior, senior, engineer, lead } = await catalog()
    const renamed = unique('Platform Engineering')
    await hr.action('saveJobFamily', { family: family.id, name: renamed })
    await hr.action('saveJobLevel', { level: junior.id, track, name: 'Associate', rank: 1, grade: 'G4' })
    // The job names its family and level, so their new names are what its readers see.
    expect(await hr.collection('jobTitles').get(engineer.id)).toMatchObject({ family: family.id, level: junior.id })
    expect(await hr.collection('jobFamilies').get(family.id)).toMatchObject({ name: renamed })
    expect(await hr.collection('jobLevels').get(junior.id)).toMatchObject({ name: 'Associate', grade: 'G4' })
    await expect(hr.action('deleteJobFamily', { family: family.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('deleteJobLevel', { level: senior.id })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveJobTitle', { jobTitle: lead.id, name: lead.name, level: null })
    await hr.action('deleteJobLevel', { level: senior.id })
    expect(await hr.collection('jobLevels').get(senior.id)).toBeNull()
    await hr.action('deleteJobTitle', { jobTitle: engineer.id })
    await hr.action('deleteJobTitle', { jobTitle: lead.id })
    await hr.action('deleteJobFamily', { family: family.id })
    expect(await hr.collection('jobFamilies').get(family.id)).toBeNull()
  })
})

describe('writes from other apps (Compensation C5)', () => {
  it('[S299] HR with the pay right writes back a raise with a key; the same key writes nothing more; an app as itself and HR without the pay right change no pay', async () => {
    const made = await hire({ firstName: 'Rafa', lastName: unique('Raise'), startDate: day(-300) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-300), amount: eur('4000'), interval: 'month' })
    const input = { employment: made.id, validFrom: day(-1), amount: eur('4200'), interval: 'month', reason: 'raise', note: 'Review 2026', key: `cycle:${made.id}:1` }
    const first = await hr.action<Written>('adjustPay', input)
    expect(first.repeated).toBe(false)
    expect(await hr.collection('payEntries').get(first.id)).toMatchObject({ amount: eur('4200.00'), reason: 'raise', validFrom: day(-1) })
    expect(await hr.action<Written>('adjustPay', { ...input, amount: eur('4300') })).toEqual({ id: first.id, repeated: true })
    expect(await hr.collection('payEntries').list({ where: { employment: made.id } })).toHaveLength(2)
    expect(await status(caller.action('adjustPay', { ...input, key: 'other' }))).toBe(403)
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Ohne Lohn GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR ohne Lohn'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const other = await hire({ firstName: 'Nina', lastName: unique('Nopay'), legalEntity: entity.id, startDate: day(-30) })
      await settle()
      expect(await status(member.action('adjustPay', { ...input, employment: other.id, key: 'x' }))).toBe(403)
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
    expect(CONTRACTS['compensation@1'].actions.adjust?.input.required).toEqual(['employment', 'validFrom', 'amount', 'interval', 'key'])
  })

  it('[S300] a write-back dated before a planned change is refused', async () => {
    const made = await hire({ firstName: 'Pia', lastName: unique('Plan'), startDate: day(-300) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-300), amount: eur('4000'), interval: 'month' })
    await hr.action('setPay', { employment: made.id, validFrom: day(30), amount: eur('4400'), interval: 'month' })
    await expect(hr.action('adjustPay', { employment: made.id, validFrom: day(1), amount: eur('4200'), interval: 'month', key: 'k1' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S301] a new target bonus replaces last year’s, which ends the day before; the same key adds nothing more; a target bonus is never once', async () => {
    const made = await hire({ firstName: 'Tara', lastName: unique('Target'), startDate: day(-400) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-400), amount: eur('5000'), interval: 'month' })
    const old = await hr.action<{ id: string }>('savePayComponent', { employment: made.id, kind: 'target-bonus', amount: eur('6000'), recurrence: 'yearly', validFrom: day(-365) })
    const input = { employment: made.id, kind: 'target-bonus', name: 'Target bonus', amount: eur('7000'), recurrence: 'yearly', validFrom: day(1), replaces: old.id, key: `cycle:${made.id}:tb` }
    const added = await hr.action<Written>('addPayComponent', input)
    expect(added.repeated).toBe(false)
    expect((await hr.collection('payComponents').get(old.id))?.validTo).toBe(day(0))
    expect(await hr.action<Written>('addPayComponent', input)).toEqual({ id: added.id, repeated: true })
    expect(await hr.collection('payComponents').list({ where: { employment: made.id } })).toHaveLength(2)
    await expect(hr.action('addPayComponent', { ...input, recurrence: 'once', replaces: undefined, key: 'once' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePayComponent', { employment: made.id, kind: 'target-bonus', amount: eur('100'), recurrence: 'once', validFrom: day(2) })).rejects.toMatchObject({ status: 400 })
    expect(await status(caller.action('addPayComponent', { ...input, key: 'app' }))).toBe(403)
  })

  it('[S302] a promotion writes the new job from a date with the other values as they are; the same key writes once; an app as itself and a date before a planned change are refused', async () => {
    const { engineer, lead } = await catalog()
    const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Kern') })
    const made = await hire({ firstName: 'Paul', lastName: unique('Promo'), startDate: day(-200), jobTitle: engineer.name, team: team.id })
    const input = { employment: made.id, validFrom: day(-1), job: lead.id, key: `cycle:${made.id}:job` }
    const first = await hr.action<Written>('changeJob', input)
    expect(await hr.collection('orgAssignments').get(first.id)).toMatchObject({ jobTitle: lead.name, job: lead.id, team: team.id, validFrom: day(-1) })
    expect(await hr.action<Written>('changeJob', input)).toEqual({ id: first.id, repeated: true })
    expect(await status(caller.action('changeJob', { ...input, key: 'app' }))).toBe(403)
    await hr.action('assign', { employment: made.id, validFrom: day(20), team: null })
    await expect(hr.action('changeJob', { ...input, validFrom: day(5), key: 'later' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S303] a target bonus is shown with the pay but not added up as money paid', async () => {
    const made = await hire({ firstName: 'Ida', lastName: unique('Ote'), startDate: day(-100) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-100), amount: eur('5000'), interval: 'month' })
    await hr.action('savePayComponent', { employment: made.id, kind: 'allowance', amount: eur('100'), recurrence: 'monthly', validFrom: day(-100) })
    await hr.action('savePayComponent', { employment: made.id, kind: 'target-bonus', amount: eur('6000'), recurrence: 'yearly', validFrom: day(-100) })
    const pay = await hr.action<{ employments: { recurring: { kind: string }[]; recurringYearly: Money | null }[] }>('personPay', { employee: made.employee })
    expect(pay.employments[0]!.recurring.map((c) => c.kind).sort()).toEqual(['allowance', 'target-bonus'])
    expect(pay.employments[0]!.recurringYearly).toEqual(eur('1200.00'))
  })
})
