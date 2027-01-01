import { describe, expect, it } from 'vitest'
import { as, company, hr, LAST_YEAR, settle, YEAR } from './helpers'

const REF = 'employment@1:0b6c2a7e-1d3f-4e5a-8b9c-0d1e2f3a4b5c:7d5b1f0e-4c1a-4f7e-9a51-0c2d3e4f5a61'
/** HR Core's `extraLeave` answer; a fake answers the same for every employment and day. */
const owed = (since: string | null) => ({ extraLeave: { result: { employment: REF, entitled: true, since } } })

type Line = { id: string; year: number; part: string; kind: string; amount: number; label: string | null; rule: string | null; reverses?: string | null }
const linesOf = async (employment: string) => (await hr.collection('ledger').list({ where: { employment, kind: 'adjustment' }, limit: 50 })) as Line[]
/** What stands: entries not reversed and not reversing. */
const standing = (lines: Line[]) => lines.filter((l) => !l.reverses && !lines.some((x) => x.reverses === l.id))

describe('extra leave for a disability (LD20, PL17)', () => {
  it('[S84] Germany: HR Core says owed, so the app books the § 208 days of last year and this one once; managers see the days, not why', async () => {
    const c = await company('DE', {}, {}, owed('2024-01-15'))
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const booked = standing(await linesOf(c.eEmployee)).filter((l) => l.label === 'disability').sort((a, b) => a.year - b.year)
    expect(booked).toHaveLength(2)
    for (const [i, year] of [LAST_YEAR, YEAR].entries()) expect(booked[i]).toMatchObject({ year, part: 'statutory', amount: 5, rule: 'de.LD20.extra' })
    const mine = (await as('employee').collection('ledger').get(booked[0]!.id)) as Line | null
    expect(mine).toMatchObject({ label: 'disability', rule: 'de.LD20.extra' })
    const seen = (await as('manager').collection('ledger').get(booked[0]!.id)) as Line | null
    expect(seen?.amount).toBe(5)
    expect(seen?.rule ?? null).toBeNull()
    expect(seen?.label ?? null).toBeNull()
  })

  it('[S85] HR’s own disability adjustment is HR’s decision: the app takes its days back', async () => {
    const c = await company('DE', {}, {}, owed('2024-01-15'))
    await hr.action('recalculate', { employment: c.eColleague })
    await settle()
    expect(standing(await linesOf(c.eColleague)).filter((l) => l.rule === 'de.LD20.extra' && l.year === YEAR)).toHaveLength(1)
    await hr.action('adjustAccount', { employment: c.eColleague, year: YEAR, part: 'statutory', amount: 3, label: 'disability', note: 'Contractual extra leave covers § 208' })
    await hr.action('recalculate', { employment: c.eColleague })
    await settle()
    const left = standing(await linesOf(c.eColleague)).filter((l) => l.label === 'disability' && l.year === YEAR)
    expect(left).toHaveLength(1)
    expect(left[0]!.amount).toBe(3)
    expect(left[0]!.rule ?? null).toBeNull()
  })

  it('[S86] Poland: owed from the year after the recognition, 10 days in hours', async () => {
    const c = await company('PL', {}, {}, owed(`${YEAR}-03-01`))
    await hr.action('recalculate', { employment: c.eManager })
    await settle()
    const booked = standing(await linesOf(c.eManager)).filter((l) => l.label === 'disability')
    expect(booked).toHaveLength(1)
    expect(booked[0]).toMatchObject({ year: YEAR, part: 'statutory', amount: 80, rule: 'pl.PL17.extra' })
  })
})
