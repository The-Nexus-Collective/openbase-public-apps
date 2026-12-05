import { describe, expect, it } from 'vitest'
import { all, day, hr, hrCore, settle, unique } from './helpers'

type Step = { id: string; key: string }

describe('steps finished at the same moment', () => {
  it('[S46] steps done at once send the mail waiting for them once and close their run exactly once; no trigger run fails', async () => {
    const core = await hrCore([{ start: day(20), country: 'NL' }])
    const step = async (name: string) => (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(name)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })).id
    const ids = await Promise.all(['Laptop', 'Badge', 'Desk', 'Account'].map(step))
    // A mail that waits for every step before it: each finished step's trigger may try to send it.
    const ready = (await hr.action<{ id: string }>('saveStep', { kind: 'mail', name: all(unique('All set')), mail: { mode: 'afterSteps', subject: all('All set'), body: all('Everything is ready'), to: [{ role: 'manager' }] } })).id
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('All at once')),
      position: 0,
      rules: [{ legalEntity: core.nl }],
      steps: [
        ...ids.map((id, i) => ({ key: `s${i}`, step: id, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -i, unit: 'days' } })),
        { key: 'ready', step: ready, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } },
      ],
    })
    const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: t.id })
    await settle()
    const steps = (await hr.action<{ steps: Step[] }>('getRun', { run })).steps.filter((s) => s.key !== 'ready')
    const since = new Date().toISOString()
    await Promise.all(steps.map((s) => hr.action('completeStep', { step: s.id, answers: { ok: true } })))
    await settle()
    expect(await hr.collection('runs').get(run)).toMatchObject({ state: 'closed', finished: 5, total: 5 })
    const history = await hr.collection('runs').history(run)
    expect(history.filter((h) => h.op === 'transition')).toHaveLength(1)
    expect(await hr.collection('steps').list({ where: { run, key: 'ready' }, limit: 1 })).toEqual([expect.objectContaining({ state: 'done', sentAt: expect.any(String) })])
    const failed = (await hr.triggers.runs({ limit: 200 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed).toEqual([])
  })

  it('[S47] closing a run with many open steps, or HR Core moving its start, changes every step at once; no trigger run fails', async () => {
    const core = await hrCore([{ start: day(20), country: 'NL' }])
    const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(`Step ${i}`)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })))
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Many')),
      position: 0,
      rules: [{ legalEntity: core.nl }],
      steps: ids.map((s, i) => ({ key: `m${i}`, step: s.id, responsible: [{ role: i % 2 ? 'manager' : 'hr' }], deadline: { anchor: 'start', offset: -i, unit: 'days' } })),
    })
    const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: t.id })
    await settle()
    const since = new Date().toISOString()
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const moved = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, startDate: day(27) }] })
    await moved.raise('changed', core.refs[0]!)
    await settle()
    await hr.action('closeRun', { run, reason: 'Hire withdrawn' })
    await settle()
    expect(await hr.collection('runs').get(run)).toMatchObject({ state: 'closed' })
    const failed = (await hr.triggers.runs({ limit: 300 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed).toEqual([])
  })
})
