import { describe, expect, it } from 'vitest'
import { all, day, hr, hrCore, settle, unique } from './helpers'

type Step = { id: string; key: string }

describe('steps finished at the same moment', () => {
  it('[S45] two steps done at once close their run exactly once, and no trigger run fails', async () => {
    const core = await hrCore([{ exit: day(30) }])
    const step = async (name: string) => (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(name)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })).id
    const [a, b] = await Promise.all([step('Badge back'), step('Keys back')])
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Two at once')),
      steps: [
        { key: 'a', step: a, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } },
        { key: 'b', step: b, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } },
      ],
    })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.id })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const steps = (await hr.action<{ steps: Step[] }>('getRun', { run: run!.id })).steps
    const since = new Date().toISOString()
    await Promise.all(steps.map((s) => hr.action('completeStep', { step: s.id, answers: { ok: true } })))
    await settle()
    const fresh = await hr.collection('runs').get(run!.id)
    expect(fresh).toMatchObject({ state: 'closed', finished: 2 })
    const history = await hr.collection('runs').history(run!.id)
    expect(history.filter((h) => h.op === 'transition')).toHaveLength(1)
    const runs = await hr.triggers.runs({ trigger: 'onStepChanged', limit: 50 })
    expect(runs.filter((r) => r.createdAt >= since && r.status === 'failed').map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })

  it('[S47] steps done at once send the mail waiting for them once and close their run exactly once; no trigger run fails', async () => {
    const core = await hrCore([{ exit: day(30) }])
    const step = async (name: string) => (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(name)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })).id
    const ids = await Promise.all(['Laptop', 'Badge', 'Keys', 'Account'].map(step))
    // A mail that waits for every step before it: each finished step's trigger may try to send it.
    const ready = (await hr.action<{ id: string }>('saveStep', { kind: 'mail', name: all(unique('All returned')), mail: { mode: 'afterSteps', subject: all('All returned'), body: all('Everything is back'), to: [{ role: 'manager' }] } })).id
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('All at once')),
      steps: [
        ...ids.map((id, i) => ({ key: `s${i}`, step: id, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: -i, unit: 'days' } })),
        { key: 'ready', step: ready, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } },
      ],
    })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.id })
    await settle()
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const steps = (await hr.action<{ steps: Step[] }>('getRun', { run: run!.id })).steps.filter((s) => s.key !== 'ready')
    const since = new Date().toISOString()
    await Promise.all(steps.map((s) => hr.action('completeStep', { step: s.id, answers: { ok: true } })))
    await settle()
    expect(await hr.collection('runs').get(run!.id)).toMatchObject({ state: 'closed', finished: 5, total: 5 })
    const history = await hr.collection('runs').history(run!.id)
    expect(history.filter((h) => h.op === 'transition')).toHaveLength(1)
    expect(await hr.collection('steps').list({ where: { run: run!.id, key: 'ready' }, limit: 1 })).toEqual([expect.objectContaining({ state: 'done', sentAt: expect.any(String) })])
    const failed = (await hr.triggers.runs({ limit: 200 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })

  it('[S48] closing a run with many open steps, or HR Core moving its exit, changes every step at once; no trigger run fails', async () => {
    const core = await hrCore([{ exit: day(30) }])
    const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(`Step ${i}`)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })))
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Many')),
      steps: ids.map((s, i) => ({ key: `m${i}`, step: s.id, responsible: [{ role: i % 2 ? 'manager' : 'hr' }], deadline: { anchor: 'exit', offset: -i, unit: 'days' } })),
    })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.id })
    await settle()
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const since = new Date().toISOString()
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const moved = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, exitDate: day(37), lastWorkingDay: day(37) }] })
    await moved.raise('changed', core.refs[0]!)
    await settle()
    await hr.action('closeRun', { run: run!.id, reason: 'Handled in person' })
    await settle()
    expect(await hr.collection('runs').get(run!.id)).toMatchObject({ state: 'closed' })
    const failed = (await hr.triggers.runs({ limit: 300 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })

  it('[S49] HR closes or cancels a run while the triggers of steps just finished still count it; nothing fails', async () => {
    // The triggers run a moment after the steps change; ending the runs a little later each time meets them midway.
    const delays = [0, 10, 20, 35, 50, 75]
    const core = await hrCore(delays.map(() => ({ exit: day(30) })))
    const ids = await Promise.all(Array.from({ length: 6 }, (_, i) => hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(`Hand back ${i}`)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })))
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Ended by hand')),
      steps: ids.map((s, i) => ({ key: `h${i}`, step: s.id, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: -i, unit: 'days' } })),
    })
    const runs: string[] = []
    for (const ref of core.refs) {
      await hr.action('startOffboarding', { employment: ref, template: t.id })
      const [run] = await hr.collection('runs').list({ where: { employment: ref }, limit: 1 })
      runs.push(run!.id)
    }
    await settle()
    const since = new Date().toISOString()
    await Promise.all(
      runs.map(async (run, i) => {
        const steps = (await hr.action<{ steps: Step[] }>('getRun', { run })).steps.slice(0, 5)
        await Promise.all(steps.map((s) => hr.action('completeStep', { step: s.id, answers: { ok: true } })))
        await new Promise((r) => setTimeout(r, delays[i]))
        if (i % 2) await hr.action('cancelRun', { run, reason: 'Exit withdrawn' })
        else await hr.action('closeRun', { run, reason: 'Handled in person' })
      }),
    )
    await settle()
    for (const [i, run] of runs.entries()) expect(await hr.collection('runs').get(run)).toMatchObject(i % 2 ? { state: 'cancelled', reason: 'Exit withdrawn' } : { state: 'closed', reason: 'Handled in person' })
    const failed = (await hr.triggers.runs({ limit: 300 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })
})
