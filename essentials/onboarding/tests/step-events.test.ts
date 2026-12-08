import { describe, expect, it } from 'vitest'
import { TEST_APPS } from '@openbase/app-sdk/testing'
import { batches } from '../server/step-events'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

type Held = { source: string; state: string; key: string; due: string | null; people: string[]; readers?: string[]; employment: string }

/** A run of two steps for an NL hire: one due already (late), one due later. */
async function stepsRun() {
  const a = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Laptop')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok'), required: true }] })).id
  const core = await hrCore([{ start: day(5), country: 'NL' }])
  const template = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Events')),
    position: 0,
    rules: [{ legalEntity: core.nl }],
    steps: [
      { key: 'late', step: a, responsible: [{ role: 'manager' }], deadline: { anchor: 'start', offset: -10, unit: 'days' } },
      { key: 'later', step: a, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } },
    ],
  })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: template.id })
  await settle()
  const steps = await hr.collection('steps').list({ where: { run }, limit: 10 })
  const held = async (key: string) => (await hr.collection('stepEvents').list({ where: { source: steps.find((s) => s.key === key)!.id }, limit: 1 }))[0] as Held | undefined
  return { core, run, steps, held }
}

describe('steps for other apps (onboarding-step@1, O21)', () => {
  it('[S66] every step of a run is held for other apps: assigned, overdue once its day passed, done; with who it is given to and its due day, never the answers', async () => {
    const { steps, held, core } = await stepsRun()
    expect(await held('later')).toMatchObject({ state: 'assigned', key: 'later', due: day(5), employment: core.refs[0] })
    expect(await held('late')).toMatchObject({ state: 'overdue' })
    expect(JSON.stringify(await held('late'))).not.toContain('answers')
    await hr.action('completeStep', { step: steps.find((s) => s.key === 'later')!.id, answers: { ok: true } })
    await settle()
    expect(await held('later')).toMatchObject({ state: 'done' })
    await hr.action('reopenStep', { step: steps.find((s) => s.key === 'later')!.id })
    await settle()
    expect(await held('later')).toMatchObject({ state: 'assigned' })
    await hr.action('skipStep', { step: steps.find((s) => s.key === 'late')!.id, reason: 'Brought their own' })
    await settle()
    expect(await held('late')).toMatchObject({ state: 'skipped' })
    expect(await as('manager').collection('stepEvents').list({ limit: 5 })).toEqual([])
  })

  it('[S67] no app reads the steps until HR names it; then it reads them as itself, and loses them when HR takes it back', async () => {
    const { held } = await stepsRun()
    expect((await held('later'))?.readers ?? []).toEqual([])
    await expect(as('manager').action('allowStepReader', { app: TEST_APPS.caller.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowStepReader', { app: TEST_APPS.caller.id, allowed: true })
    expect((await hr.action<{ items: { id: string; allowed: boolean }[] }>('stepReaderApps', {})).items.find((a) => a.id === TEST_APPS.caller.id)).toMatchObject({ allowed: true })
    expect((await held('later'))?.readers).toEqual([TEST_APPS.caller.id])
    await hr.action('allowStepReader', { app: TEST_APPS.caller.id, allowed: false })
    expect((await held('later'))?.readers ?? []).toEqual([])
  })

  it('[S68] nobody but the app moves a held step, so other apps hear only what happened to the step; held steps go with the person (O20)', async () => {
    const { core, held } = await stepsRun()
    const later = (await hr.collection('stepEvents').list({ where: { source: (await held('later'))!.source }, limit: 1 }))[0]!
    const late = (await hr.collection('stepEvents').list({ where: { source: (await held('late'))!.source }, limit: 1 }))[0]!
    for (const [id, t] of [[later.id, 'overdue'], [later.id, 'complete'], [later.id, 'skip'], [late.id, 'ontime'], [late.id, 'reopen']] as const) {
      await expect(hr.collection('stepEvents').transition(id, t)).rejects.toMatchObject({ status: 403 })
      await expect(as('manager').collection('stepEvents').transition(id, t)).rejects.toBeTruthy()
    }
    await core.employees.raise('erased', core.newHires[0]!)
    await settle()
    expect(await held('later')).toBeUndefined()
  })

  it('[S85] HR naming an app reaches every held step; the night keeps it and marks late steps overdue; taking it back reaches every one', async () => {
    const { held } = await stepsRun()
    await hr.action('allowStepReader', { app: TEST_APPS.caller.id, allowed: true })
    await hr.triggers.fire('daily')
    await settle()
    expect(await held('late')).toMatchObject({ state: 'overdue', readers: [TEST_APPS.caller.id] })
    expect(await held('later')).toMatchObject({ state: 'assigned', readers: [TEST_APPS.caller.id] })
    await hr.action('allowStepReader', { app: TEST_APPS.caller.id, allowed: false })
    expect((await held('late'))?.readers ?? []).toEqual([])
  })

  it('writes held steps a hundred at a time, in order, none left out', () => {
    const rows = Array.from({ length: 250 }, (_, i) => i)
    const slices = batches(rows)
    expect(slices.map((b) => b.length)).toEqual([100, 100, 50])
    expect(slices.flat()).toEqual(rows)
    expect(batches([])).toEqual([])
  })
})
