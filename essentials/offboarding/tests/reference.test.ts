import { describe, expect, it } from 'vitest'
import { as, day, hr, hrCore, settle } from './helpers'

type Step = { id: string; key: string; state: string; kind: string; answers: Record<string, unknown> }

/** A German exit started with the pack's template, which has the reference step. */
async function exitWithReferenceStep() {
  const core = await hrCore([{ exit: day(30) }])
  const { template } = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
  await hr.action('startOffboarding', { employment: core.refs[0]!, template })
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  const step = (await hr.action<{ steps: Step[] }>('getRun', { run: run!.id })).steps.find((s) => s.key === 'common-reference')!
  return { core, run: run!, step }
}

describe('the reference step (O12, O27, OP31)', () => {
  it('[S41] HR asks References for the final reference; the step remembers it and is done when References issues it', async () => {
    const { core, run, step } = await exitWithReferenceStep()
    expect(step).toMatchObject({ kind: 'reference', state: 'open' })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const refs = await fakeHolder('reference@1', { records: [{ employee: core.leavers[0], employment: core.refs[0], kind: 'final' }] })
    await fakeHolder('reference@1', { records: [{ id: refs.refs[0]!.split(':').pop(), employee: core.leavers[0], employment: core.refs[0], kind: 'final' }], answers: { request: { result: { id: refs.refs[0] } } } })
    await expect(as('manager').action('askReference', { step: step.id })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('askReference', { step: step.id })).toEqual({ asked: true, reference: refs.refs[0] })
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ answers: { reference: refs.refs[0] } })
    await refs.raise('issued', refs.refs[0]!)
    await settle()
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ state: 'done' })
    expect((await hr.collection('runs').get(run.id))?.finished).toBeGreaterThan(0)
  })

  it('[S42] a reference cancelled in References is forgotten and HR told; without References HR writes the reference or opinia into the step', async () => {
    const { core, step } = await exitWithReferenceStep()
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const refs = await fakeHolder('reference@1', { records: [{ employee: core.leavers[0], employment: core.refs[0], kind: 'final' }], answers: {} })
    await fakeHolder('reference@1', { records: [{ id: refs.refs[0]!.split(':').pop(), employee: core.leavers[0], employment: core.refs[0], kind: 'final' }], answers: { request: { result: { id: refs.refs[0] } } } })
    await hr.action('askReference', { step: step.id })
    await refs.raise('cancelled', refs.refs[0]!)
    await settle()
    expect((await hr.collection('steps').get(step.id))?.answers).not.toHaveProperty('reference')
    expect((await as('admin').notifications.list()).items.some((n) => /cancelled/.test((n as { title: string }).title))).toBe(true)
    await fakeHolder('reference@1', { records: [], answers: { request: { error: { status: 403, message: 'not HR of References' } } } })
    expect(await hr.action('askReference', { step: step.id })).toEqual({ asked: false })
    await hr.action('completeStep', { step: step.id, answers: { text: 'Erik worked with us as an engineer.', handedOver: true } })
    expect(await hr.collection('steps').get(step.id)).toMatchObject({ state: 'done', answers: { text: 'Erik worked with us as an engineer.', handedOver: true } })
  })
})
