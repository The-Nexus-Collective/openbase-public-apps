import { describe, expect, it } from 'vitest'
import { scenarioFacts } from '../rules/core'
import { PACKS } from '../rules/registry'
import { birthKey, certificateKey, pastRetention, yearEnd, yearKept, type UntilOf } from '../shared/retention'
import { company, hr, people, settle, type Made } from './helpers'

// Polish employments that ended in 2015: Leave's own ten years ran out at the end of 2025.
const ENDED = { startDate: '2010-01-01', exitDate: '2015-06-30' }
const REF = 'employment@1:0b6c2a7e-1d3f-4e5a-8b9c-0d1e2f3a4b5c:7d5b1f0e-4c1a-4f7e-9a51-0c2d3e4f5a61'
/** HR Core's `polishRetention` answer; a fake answers the same for every employment. */
const answers = (years: number, deleteFrom: string | null) => ({ polishRetention: { result: { employment: REF, years, deleteFrom } } })

const book = (person: string, day: string) => hr.action<Made>('requestAbsence', { type: 'unpaid', startDate: day, endDate: day, person })
const stays = async (id: string) => (await hr.collection('absences').get(id)) !== null

describe('how long Polish leave records are kept (PL32, OP34)', () => {
  it('[S82] HR Core’s 50 years keep the records; its first day of destruction holds them until then', async () => {
    const c = await company('PL', ENDED, ENDED, answers(50, null))
    const kept = await book(people.employee.id, '2015-03-02')
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(await stays(kept.id)).toBe(true)

    const d = await company('PL', ENDED, ENDED, answers(10, '2099-02-01'))
    const waiting = await book(people.colleague.id, '2015-03-09')
    await settle()
    await hr.action('recalculate', { employment: d.eColleague })
    await settle()
    expect(await stays(waiting.id)).toBe(true)
  })

  it('[S83] after HR Core’s ten years they go, unless HR set the flag for 50 years', async () => {
    const c = await company('PL', ENDED, ENDED, answers(10, '2026-02-01'))
    const flagged = await book(people.employee.id, '2015-04-06')
    const plain = await book(people.colleague.id, '2015-04-13')
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'flag', key: 'records-50-years', from: '2010-01-01' })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await hr.action('recalculate', { employment: c.eColleague })
    await settle()
    expect(await stays(flagged.id)).toBe(true)
    expect(await stays(plain.id)).toBe(false)
  })
})

describe('what the nightly run deletes past retention (L24, PQ8)', () => {
  const de = PACKS.DE!
  const pl = PACKS.PL!
  const deFacts = scenarioFacts({ id: 'l24', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, 'DE')
  const deUntil: UntilOf = (record, date) => de.retention({ record, facts: deFacts, date })
  const TODAY = '2026-12-10'

  it('[S121] German notices (LD6) and reductions go three years after the year their days could last be claimed; births and orphaned sick notes go too', () => {
    // 2021's days could last be claimed in 2022: kept to the end of 2025, gone in December 2026. 2022's stay to the end of 2026.
    expect(pastRetention(deUntil, { record: 'absence', date: yearEnd(2021) }, TODAY)).toBe(true)
    expect(pastRetention(deUntil, { record: 'absence', date: yearEnd(2022) }, TODAY)).toBe(false)
    expect(yearKept(deUntil, 2021, TODAY)).toBe(false)
    expect(yearKept(deUntil, 2022, TODAY)).toBe(true)
    // A birth counts from the end of its protection period, else from the birth, never from today.
    expect(birthKey({ periodTo: '2021-08-10', actualBirth: '2021-06-01', expectedBirth: '2021-06-05' }).date).toBe('2021-08-10')
    expect(birthKey({ periodTo: null, actualBirth: null, expectedBirth: '2021-06-05' })).toEqual({ record: 'absence', date: '2021-06-05' })
    expect(pastRetention(deUntil, birthKey({ expectedBirth: '2021-06-05' }), TODAY)).toBe(true)
    // A sick note whose absence is gone counts from the last day it names: one year after that year (L24).
    expect(certificateKey({ receivedOn: null, issuedOn: '2024-03-01', dueFrom: '2024-02-27' }, null, TODAY)).toEqual({ record: 'certificate', date: '2024-03-01' })
    expect(pastRetention(deUntil, certificateKey({ dueFrom: '2024-02-27' }, null, TODAY), TODAY)).toBe(true)
    expect(pastRetention(deUntil, certificateKey({ dueFrom: '2025-02-27' }, null, TODAY), TODAY)).toBe(false)
  })

  it('[S122] a Polish leave year stays while the employment runs and for ten years after its end (PL32)', () => {
    const running = scenarioFacts({ id: 'pq8', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, 'PL')
    const untilOf = (facts: typeof running): UntilOf => (record, date) => pl.retention({ record, facts, date })
    expect(yearKept(untilOf(running), 2010, TODAY)).toBe(true)
    expect(yearKept(untilOf({ ...running, exit: '2015-06-30' }), 2014, TODAY)).toBe(false)
    expect(yearKept(untilOf({ ...running, exit: '2016-06-30' }), 2014, TODAY)).toBe(true)
  })
})
