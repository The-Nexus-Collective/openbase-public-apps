import { describe, expect, it } from 'vitest'
import { destroyBy, destroyNotice, holdEnd } from '../shared/retention'
import { as, day, hire, hr, settle, unique } from './helpers'

type Hold = { id: string; endedOn: string | null; toldOn: string | null; tellFrom: string | null; keptUntil: string | null }
type Due = { employee: string; stage: string }
const dueOf = async (employee: string) => (await hr.action<{ due: Due[] }>('retentionOverview', {})).due.find((d) => d.employee === employee)

describe('proceedings holding a Polish file, and its destruction (OP34)', () => {
  it('[S283] proceedings keep a Polish file until 12 months after they ended and the person was told they may collect it; then HR has 12 months to destroy it', async () => {
    expect(holdEnd({ endedOn: null })).toBeNull()
    expect(holdEnd({ endedOn: '2025-03-10' })).toBeNull()
    expect(holdEnd({ endedOn: '2025-03-10', toldOn: '2026-03-12' })).toBe('2026-04-12')
    expect(holdEnd({ endedOn: '2025-03-10', toldOn: '2025-04-01' })).toBe('2026-03-10')
    expect(destroyBy('2037-02-01')).toBe('2038-01-31')
    expect(destroyNotice('2037-02-01', '2037-01-31')).toBeNull()
    expect(destroyNotice('2037-02-01', '2037-02-01')).toBe('open')
    expect(destroyNotice('2037-02-01', '2038-01-01')).toBe('soon')
    expect(destroyNotice('2037-02-01', '2038-02-01')).toBe('late')

    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Proces Sp. z o.o.'), country: 'PL' })
    const made = await hire({ firstName: 'Adam', lastName: unique('Sprawa'), legalEntity: polish.id, startDate: day(-6000), exitDate: day(-5000) })
    // ZUS OSW and RIA filed: kept 10 years, not 50.
    await hr.action('updateEmployment', { employment: made.id, zusReported: true })
    await settle()
    expect(await dueOf(made.employee)).toMatchObject({ stage: 'delete' })

    const hold = (await hr.action<{ hold: Hold }>('saveFileHold', { employee: made.employee, noticedOn: day(-900), note: 'Sąd Rejonowy, IV P 12/24' })).hold
    expect(await dueOf(made.employee)).toBeUndefined()
    await expect(hr.action('deletePerson', { employee: made.employee })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('saveFileHold', { hold: hold.id, toldOn: day(-10) })).rejects.toMatchObject({ status: 400 })
    const ended = (await hr.action<{ hold: Hold }>('saveFileHold', { hold: hold.id, endedOn: day(-400) })).hold
    expect(ended).toMatchObject({ endedOn: day(-400), toldOn: null, keptUntil: null })
    expect(ended.tellFrom! <= day(0)).toBe(true)
    await expect(hr.action('reducePerson', { employee: made.employee })).rejects.toMatchObject({ status: 409 })
    const told = (await hr.action<{ hold: Hold }>('saveFileHold', { hold: hold.id, toldOn: day(-40) })).hold
    expect(told.keptUntil! <= day(0)).toBe(true)
    expect(await dueOf(made.employee)).toMatchObject({ stage: 'delete' })

    const german = await hire({ firstName: 'Gerd', lastName: unique('Verfahren'), legalEntity: (await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Verfahren GmbH'), country: 'DE' })).id, startDate: day(-300) })
    await expect(hr.action('saveFileHold', { employee: german.employee })).rejects.toMatchObject({ status: 409 })
  })

  it('[S284] only HR of the person reads and records proceedings holding a file', async () => {
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Tajne Sp. z o.o.'), country: 'PL' })
    const made = await hire({ firstName: 'Ewa', lastName: unique('Sprawa'), legalEntity: polish.id, startDate: day(-400) })
    await settle()
    for (const who of ['member', 'employee', 'colleague'] as const) {
      const client = as(who)
      const calls = [() => client.action('fileHoldList', { employee: made.employee }), () => client.action('saveFileHold', { employee: made.employee })]
      for (const call of calls) expect([403, 404]).toContain(await call().then(() => 200, (err: { status?: number }) => err.status))
    }
  })
})
