import { beforeAll, describe, expect, it } from 'vitest'
import { fixedTermsOf } from '../shared/exits'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { as, day, hire, hr, personOf, settle, stateOf, unique, week, type Hired } from './helpers'

type Employment = Record<string, unknown> & { id: string; state: string; masked?: string[] }
type Overview = { employments: (Employment & { warnings: string[] })[] }
type Planned = { hours: number; reason: string }

const manager = as('manager')
let boss: Hired

beforeAll(async () => {
  boss = await personOf('manager')
})

const employment = async (id: string) => (await hr.collection('employments').get(id)) as Employment

describe('exits, fixed terms and probation', () => {
  it('[S35] a second employment with the same legal entity on the same days is refused; one after the end is a rehire', async () => {
    const first = await hire({ firstName: 'Hedy', lastName: unique('Lamarr'), startDate: day(-100), contractEndDate: day(100) })
    await expect(hr.action('hire', { employee: first.employee, startDate: day(50) })).rejects.toMatchObject({ status: 409 })
    const again = await hire({ employee: first.employee, startDate: day(101) })
    expect((await stateOf(again.id)).employment).toBe('hired')
    await expect(hr.action('updateEmployment', { employment: first.id, contractEndDate: day(150) })).rejects.toMatchObject({ status: 409 })
  })

  it('[S36][S130] HR records how and why someone leaves; the manager sees the end and the last working day, never the reason', async () => {
    const made = await hire({ firstName: 'Katherine', lastName: unique('Johnson'), startDate: day(-400), manager: boss.employee })
    await hr.action('endEmployment', {
      employment: made.id,
      exitDate: day(60),
      lastWorkingDay: day(20),
      exitType: 'resignation',
      noticeReceivedOn: day(-1),
      exitReason: 'Moves abroad',
      regretted: true,
    })
    await settle()
    expect(await employment(made.id)).toMatchObject({ state: 'leaving', exitDate: day(60), lastWorkingDay: day(20), exitType: 'resignation', exitReason: 'Moves abroad', regretted: true })
    const seen = (await manager.collection('employments').get(made.id)) as Employment
    expect(seen).toMatchObject({ exitDate: day(60), lastWorkingDay: day(20) })
    expect(seen.exitType).toBeUndefined()
    expect(seen.exitReason).toBeUndefined()
    expect(seen.masked).toEqual(expect.arrayContaining(['exitType', 'noticeReceivedOn', 'exitReason', 'regretted']))
    // OPEN-233: employment@1 shares the day the notice came in, masked like the exit type, so Offboarding takes it as its notice anchor.
    expect(CONTRACTS['employment@1'].fields.noticeReceivedOn).toEqual({ type: 'date' })
    expect(app.contracts?.holds?.['employment@1']?.fields).toMatchObject({ noticeReceivedOn: 'noticeReceivedOn', exitType: 'exitType' })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-400), ...week(8, 8) })
    const released = await hr.action<Planned>('plannedHours', { employment: made.id, date: day(30) })
    expect(released).toMatchObject({ hours: 0, reason: 'released' })
    await expect(hr.action('endEmployment', { employment: made.id, exitDate: day(60), exitType: 'resignation', lastWorkingDay: day(61) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('endEmployment', { employment: made.id, exitDate: day(60) })).rejects.toMatchObject({ status: 400 })
  })

  it('[S37] an exit taken back before its day lets the employment run on; afterwards it is a rehire', async () => {
    const made = await hire({ firstName: 'Mary', lastName: unique('Jackson'), startDate: day(-300) })
    await hr.action('endEmployment', { employment: made.id, exitDate: day(30), exitType: 'resignation', exitReason: 'Offer elsewhere', regretted: true })
    await settle()
    expect(await stateOf(made.id)).toEqual({ employment: 'leaving', person: 'departing' })
    await hr.action('takeBackExit', { employment: made.id })
    await settle()
    expect(await stateOf(made.id)).toEqual({ employment: 'active', person: 'active' })
    const e = await employment(made.id)
    for (const k of ['exitDate', 'exitType', 'exitReason', 'regretted', 'lastWorkingDay', 'noticeReceivedOn']) expect(e[k] ?? null).toBeNull()
    await expect(hr.action('takeBackExit', { employment: made.id })).rejects.toMatchObject({ status: 409 })
    const gone = await hire({ firstName: 'Dorothy', lastName: unique('Vaughan'), startDate: day(-300), exitDate: day(-2) })
    await expect(hr.action('takeBackExit', { employment: gone.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S38] a fixed term about to run out ends by itself; extending it takes that exit back and counts the extension', async () => {
    const made = await hire({ firstName: 'Annie', lastName: unique('Easley'), startDate: day(-200), contractEndDate: day(10) })
    expect(await employment(made.id)).toMatchObject({ state: 'leaving', exitDate: day(10), exitType: 'fixed-term-end', fixedTermWithReason: false })
    await expect(hr.action('takeBackExit', { employment: made.id })).rejects.toMatchObject({ status: 409 })
    await hr.action('updateEmployment', { employment: made.id, contractEndDate: day(200) })
    await settle()
    const extended = await employment(made.id)
    expect(extended).toMatchObject({ state: 'active', contractEndDate: day(200), contractExtensions: 1 })
    expect(extended.exitDate ?? null).toBeNull()
    const later = await hire({ firstName: 'Christine', lastName: unique('Darden'), startDate: day(-10), contractEndDate: day(100) })
    expect((await employment(later.id)).exitDate ?? null).toBeNull()
  })

  it('[S39] probation is passed when it is over without an exit, and ended by an exit inside it', async () => {
    const passed = await hire({ firstName: 'Margaret', lastName: unique('Hamilton'), startDate: day(-200), probationEndDate: day(-20) })
    expect((await employment(passed.id)).probationOutcome).toBe('passed')
    const ended = await hire({ firstName: 'Frances', lastName: unique('Allen'), startDate: day(-10), probationEndDate: day(80) })
    await hr.action('endEmployment', { employment: ended.id, exitDate: day(20), exitType: 'dismissal', noticeReceivedOn: day(0) })
    await settle()
    expect((await employment(ended.id)).probationOutcome).toBe('ended')
    await hr.action('takeBackExit', { employment: ended.id })
    await settle()
    expect((await employment(ended.id)).probationOutcome ?? null).toBeNull()
  })

  it('[S40] HR is warned about a fixed term without objective reason that runs over two years or follows an earlier employment', async () => {
    const long = await hr.action<Hired & { warnings: string[] }>('hire', { firstName: 'Radia', lastName: unique('Perlman'), startDate: day(0), contractEndDate: day(800) })
    expect(long.warnings).toEqual(['over-two-years'])
    const reasoned = await hr.action<Hired & { warnings: string[] }>('hire', { firstName: 'Shafi', lastName: unique('Goldwasser'), startDate: day(0), contractEndDate: day(800), fixedTermWithReason: true })
    expect(reasoned.warnings).toEqual([])
    await settle()
    const first = await hire({ firstName: 'Adele', lastName: unique('Goldberg'), startDate: day(-500), exitDate: day(-100) })
    const again = await hr.action<Hired & { warnings: string[] }>('hire', { employee: first.employee, startDate: day(1), contractEndDate: day(300) })
    expect(again.warnings).toEqual(['earlier-employment'])
    await settle()
    const view = await hr.action<Overview>('personOverview', { employee: first.employee })
    expect(view.employments.find((e) => e.id === again.id)?.warnings).toEqual(['earlier-employment'])
  })

  it('[S41] the daily run tells HR and the manager ahead of the end of a fixed term and of probation', async () => {
    const made = await hire({ firstName: 'Jean', lastName: unique('Sammet'), startDate: day(-150), manager: boss.employee, contractEndDate: day(10), probationEndDate: day(5) })
    await hr.triggers.fire('daily')
    await settle()
    const told = (await manager.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === made.id)
    expect(told.length).toBe(2)
    expect(told.every((n) => n.path === `/people/${made.employee}`)).toBe(true)
    expect((await hr.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === made.id).length).toBe(2)
    await hr.triggers.fire('daily')
    await settle()
    expect((await manager.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === made.id).length).toBe(2)
  })

  it('[S262] a Polish exit carries the mode and legal basis the work certificate names, proposed from the type; a German one none', async () => {
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Koniec Sp. z o.o.'), country: 'PL' })
    const pl = await hire({ firstName: 'Iga', lastName: unique('Koniec'), legalEntity: polish.id, startDate: day(-300) })
    const proposed = await hr.action<Record<string, unknown>>('endEmployment', { employment: pl.id, exitDate: day(30), exitType: 'dismissal' })
    expect(proposed).toMatchObject({ exitMode: 'notice-by-employer', exitLegalBasis: 'art. 30 § 1 pkt 2 KP' })
    const chosen = await hr.action<Record<string, unknown>>('endEmployment', { employment: pl.id, exitDate: day(1), exitType: 'dismissal', exitMode: 'without-notice-fault', exitLegalBasis: 'art. 52 § 1 pkt 1 KP' })
    expect(chosen).toMatchObject({ exitMode: 'without-notice-fault', exitLegalBasis: 'art. 52 § 1 pkt 1 KP' })
    const back = await hr.action<Record<string, unknown>>('takeBackExit', { employment: pl.id })
    expect(back.exitMode ?? null).toBeNull()
    expect(back.exitLegalBasis ?? null).toBeNull()
    const retired = await hr.action<Record<string, unknown>>('endEmployment', { employment: pl.id, exitDate: day(30), exitType: 'retirement' })
    expect(retired.exitMode ?? null).toBeNull()
    const de = await hire({ firstName: 'Udo', lastName: unique('Ende'), startDate: day(-300) })
    const german = await hr.action<Record<string, unknown>>('endEmployment', { employment: de.id, exitDate: day(30), exitType: 'dismissal' })
    expect(german.exitMode ?? null).toBeNull()
  })

  it('[S263] fixed-term contracts with one employer as art. 25¹ KP counts them: each extension another, the trial contract not', async () => {
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Umowy Sp. z o.o.'), country: 'PL' })
    const trial = await hire({ firstName: 'Ewa', lastName: unique('Umowa'), legalEntity: polish.id, startDate: day(-400), contractEndDate: day(-311), contractKind: 'trial' })
    const fixed = await hire({ employee: trial.employee, legalEntity: polish.id, startDate: day(-300), contractEndDate: day(65), contractKind: 'fixed-term' })
    await hr.action('updateEmployment', { employment: fixed.id, contractEndDate: day(100) })
    expect(fixedTermsOf([{ startDate: '2026-01-01', contractEndDate: '2026-01-31' }, { startDate: '2025-01-01', contractEndDate: '2025-03-31', contractKind: 'trial' }])).toEqual({ contracts: 1, days: 31 })
    expect(await hr.action('fixedTermsFor', { employment: fixed.id })).toEqual({ employment: fixed.id, contractKind: 'fixed-term', contracts: 2, days: 401 })
    expect(await hr.action('fixedTermsFor', { employment: trial.id })).toMatchObject({ contractKind: 'trial', contracts: 2 })
    await expect(as('manager').action('fixedTermsFor', { employment: fixed.id })).rejects.toMatchObject({ status: 404 })
  })
})
