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
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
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
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })

  it('[S71] HR closes runs and HR Core ends employments while the triggers of steps just finished still count them; nothing fails', async () => {
    // The triggers run a moment after the steps change; ending the runs a little later each time meets them midway.
    const delays = Array.from({ length: 12 }, (_, i) => i * 8)
    const core = await hrCore(delays.map(() => ({ start: day(20), country: 'NL' as const })))
    const ids = await Promise.all(Array.from({ length: 3 }, (_, i) => hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(`Prepare ${i}`)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })))
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Ended early')),
      position: 0,
      rules: [{ legalEntity: core.nl }],
      steps: ids.map((s, i) => ({ key: `p${i}`, step: s.id, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -i, unit: 'days' } })),
    })
    const runs: string[] = []
    for (const ref of core.refs) runs.push((await hr.action<{ run: string }>('startOnboarding', { employment: ref, template: t.id })).run)
    await settle()
    const since = new Date().toISOString()
    await Promise.all(
      runs.map(async (run, i) => {
        const steps = (await hr.action<{ steps: Step[] }>('getRun', { run })).steps.slice(0, 2)
        await Promise.all(steps.map((s) => hr.action('completeStep', { step: s.id, answers: { ok: true } })))
        await new Promise((r) => setTimeout(r, delays[i]))
        if (i % 2) await core.employments.raise('left', core.refs[i]!)
        else await hr.action('closeRun', { run, reason: 'Hire withdrawn' })
      }),
    )
    await settle()
    for (const [i, run] of runs.entries()) {
      const fresh = await hr.collection('runs').get(run)
      expect(fresh).toMatchObject(i % 2 ? { state: 'cancelled', reason: 'employment-ended' } : { state: 'closed', reason: 'Hire withdrawn' })
      expect((await hr.collection('runs').history(run)).filter((h) => h.op === 'transition')).toHaveLength(1)
    }
    const failed = (await hr.triggers.runs({ limit: 300 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })

  it('[S72] HR gives runs another template while the trigger of the step just finished counts them; the runs stay open with the new steps', async () => {
    // A trigger runs some tens of milliseconds after its step changed: one delay per run, 8 ms apart, meets it.
    const delays = Array.from({ length: 16 }, (_, i) => i * 8)
    const core = await hrCore(delays.map(() => ({ start: day(20), country: 'NL' as const })))
    const step = async (name: string) => (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(name)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })).id
    const [first, second, other] = await Promise.all([step('Contract'), step('Laptop'), step('Desk')])
    const deadline = { anchor: 'start', offset: 0, unit: 'days' }
    const before = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Before')),
      position: 0,
      rules: [{ legalEntity: core.nl }],
      steps: [
        { key: 'a', step: first, responsible: [{ role: 'hr' }], deadline },
        { key: 'b', step: second, responsible: [{ role: 'hr' }], deadline },
      ],
    })
    const after = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('After')), steps: [{ key: 'c', step: other, responsible: [{ role: 'hr' }], deadline }] })
    const runs: string[] = []
    for (const ref of core.refs) runs.push((await hr.action<{ run: string }>('startOnboarding', { employment: ref, template: before.id })).run)
    await settle()
    const since = new Date().toISOString()
    const gone = new Map<string, string>()
    await Promise.all(
      runs.map(async (run, i) => {
        const before = (await hr.action<{ steps: Step[] }>('getRun', { run })).steps
        const a = before.find((s) => s.key === 'a')!
        gone.set(run, before.find((s) => s.key === 'b')!.id)
        await hr.action('completeStep', { step: a.id, answers: { ok: true } })
        await new Promise((r) => setTimeout(r, delays[i]))
        // The open step b goes; until c is written the run must never look finished.
        await hr.action('changeTemplate', { run, template: after.id })
      }),
    )
    await settle()
    for (const run of runs) {
      expect(await hr.collection('runs').get(run)).toMatchObject({ state: 'open', template: after.id, total: 2, finished: 1 })
      expect((await hr.action<{ steps: Step[] }>('getRun', { run })).steps.map((s) => s.key).sort()).toEqual(['a', 'c'])
      // The order itself, which the timing above meets only now and then: c is written before b goes.
      const [c] = await hr.collection('steps').list({ where: { run, key: 'c' }, limit: 1 })
      const deleted = (await hr.collection('steps').history(gone.get(run)!)).find((h) => h.op === 'delete')
      expect(c!.createdAt < deleted!.at).toBe(true)
    }
    const failed = (await hr.triggers.runs({ limit: 300 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })
})
