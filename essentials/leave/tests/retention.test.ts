import { describe, expect, it } from 'vitest'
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
