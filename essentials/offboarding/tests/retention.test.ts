import { describe, expect, it } from 'vitest'
import { day, exitTemplate, hr, hrCore, settle } from './helpers'

describe('retention (O20, OD35)', () => {
  it('[S44] when HR Core reduces or erases the person, their offboardings go for good, a closed one expiring first; only the app expires a run', async () => {
    const core = await hrCore([{ exit: day(-400) }, { exit: day(30) }])
    const t = await exitTemplate({ legalEntity: core.de })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.template })
    await hr.action('startOffboarding', { employment: core.refs[1]!, template: t.template })
    const [closed] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const [open] = await hr.collection('runs').list({ where: { employment: core.refs[1]! }, limit: 1 })
    await hr.action('closeRun', { run: closed!.id, reason: 'Done on paper' })
    await expect(hr.collection('runs').transition(closed!.id, 'expire')).rejects.toMatchObject({ status: 403 })
    await core.employees.raise('reduced', core.leavers[0]!)
    await settle()
    expect(await hr.collection('runs').get(closed!.id)).toBeNull()
    expect(await hr.collection('steps').list({ where: { run: closed!.id }, limit: 5 })).toEqual([])
    expect(await hr.collection('runs').get(open!.id)).toBeTruthy()
    await core.employees.raise('erased', core.leavers[1]!)
    await settle()
    expect(await hr.collection('runs').get(open!.id)).toBeNull()
  })
})
