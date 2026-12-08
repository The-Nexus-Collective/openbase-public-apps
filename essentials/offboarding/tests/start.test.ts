import { describe, expect, it } from 'vitest'
import { startKey } from '../server/start'
import { as, day, exitTemplate, hr, hrCore, settle } from './helpers'

const runOf = async (employment: string) => (await hr.collection('runs').list({ where: { employment }, limit: 1 }))[0]
const missOf = async (employment: string) => (await hr.collection('starts').list({ where: { employment }, limit: 1 }))[0]
const told = async (miss: string) => (await as('admin').notifications.list({ limit: 100 })).items.filter((n) => n.record.collection === 'starts' && n.record.id === miss)

describe('an exit starts its offboarding on its own, or HR hears why not (OPEN-224)', () => {
  it('[S54] an exit at a legal entity HR Core gives with its country starts a run with the template for that country', async () => {
    const core = await hrCore([{ exit: day(40), country: 'SE' }])
    await exitTemplate({ country: 'SE', legalEntity: core.se })
    await core.employments.raise('leaving', core.refs[0]!)
    await settle()
    expect(await runOf(core.refs[0]!)).toMatchObject({ state: 'open', country: 'SE', total: 3 })
    expect(await missOf(core.refs[0]!)).toBeUndefined()
  })

  it('[S55] when HR Core does not give the legal entity, no run starts on a guess: the app asks again, then tells HR; a later answer starts it', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const seId = crypto.randomUUID()
    const core = await hrCore([{ exit: day(40), country: 'SE' }], { seEntity: { id: seId, readable: false } })
    await exitTemplate({ country: 'SE', legalEntity: core.se })
    const employment = core.refs[0]!
    await core.employments.raise('leaving', employment)
    await settle()
    expect(await runOf(employment)).toBeUndefined()
    expect(await missOf(employment)).toBeUndefined()
    for (let attempt = 0; attempt < 3; attempt++) {
      await hr.triggers.fire('startTimer', startKey(employment))
      await settle()
    }
    expect(await runOf(employment)).toBeUndefined()
    const miss = await missOf(employment)
    expect(miss).toMatchObject({ problem: 'unread' })
    expect((await told(miss!.id)).map((n) => n.title)).toEqual(['No offboarding started for Leaver0 Person'])
    // HR Core answers now; the exit raised again starts the run and the reason goes.
    await fakeHolder('legal-entity@1', { records: [{ id: seId, name: 'Acme AB', country: 'SE' }] })
    await core.employments.raise('leaving', employment)
    await settle()
    expect(await runOf(employment)).toMatchObject({ state: 'open', country: 'SE' })
    expect(await missOf(employment)).toBeUndefined()
    expect((await hr.triggers.runs({ trigger: 'startTimer' })).filter((r) => r.status === 'failed')).toEqual([])
  })

  it('[S56] an exit no template fits is kept with the reason and HR is told once; someone without HR reads nothing', async () => {
    const core = await hrCore([{ exit: day(40), country: 'SE' }])
    await exitTemplate({ country: 'SE', legalEntity: core.se, relationship: 'contractor' })
    const employment = core.refs[0]!
    await core.employments.raise('leaving', employment)
    await settle()
    await core.employments.raise('leaving', employment)
    await settle()
    expect(await runOf(employment)).toBeUndefined()
    const miss = await missOf(employment)
    expect(miss).toMatchObject({ problem: 'noTemplate' })
    expect(await told(miss!.id)).toHaveLength(1)
    expect(await as('employee').collection('starts').list({ where: { employment }, limit: 1 })).toEqual([])
  })

  it('[S62] an exit already in the past (a former employee taken over) starts no run and tells HR nothing; HR can still start one (OPEN-246)', async () => {
    const core = await hrCore([{ exit: day(-400), country: 'SE' }, { exit: day(-1), country: 'SE' }, { exit: day(0), country: 'SE' }])
    await exitTemplate({ country: 'SE', legalEntity: core.se })
    const [old, yesterday, today] = core.refs as [string, string, string]
    const misses = async () => (await as('admin').notifications.list({ limit: 100 })).items.filter((n) => n.record.collection === 'starts').length
    const before = await misses()
    for (const ref of [old, yesterday, today]) await core.employments.raise('leaving', ref)
    await settle()
    for (const ref of [old, yesterday]) {
      expect(await runOf(ref)).toBeUndefined()
      expect(await missOf(ref)).toBeUndefined()
    }
    expect(await misses()).toBe(before)
    expect(await runOf(today)).toMatchObject({ state: 'open' })
    expect(await hr.action('startOffboarding', { employment: old })).toMatchObject({ run: expect.any(String) })
  })
})
