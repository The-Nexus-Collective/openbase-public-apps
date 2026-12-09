import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

/** Two hires, each with a run of two steps (an upload by HR, a step for the manager); the first run closed. */
async function twoRuns() {
  const core = await hrCore([{ start: day(20), country: 'NL' }, { start: day(25), country: 'NL' }])
  const step = async (name: string, items: unknown[]) => (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(name)), items })).id
  const contract = await step('Contract', [{ key: 'scan', type: 'upload', label: all('Scan') }, { key: 'signed', type: 'checkbox', label: all('Signed'), required: true }])
  const desk = await step('Desk', [{ key: 'ready', type: 'checkbox', label: all('Ready'), required: true }])
  const template = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Retention')),
    position: 0,
    rules: [{ legalEntity: core.nl }],
    steps: [
      { key: 'contract', step: contract, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -5, unit: 'days' } },
      { key: 'desk', step: desk, responsible: [{ role: 'manager' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } },
    ],
  })
  const runs: string[] = []
  for (const employment of core.refs) runs.push((await hr.action<{ run: string }>('startOnboarding', { employment, template: template.id })).run)
  const [first] = await hr.collection('steps').list({ where: { run: runs[0]!, key: 'contract' }, limit: 1 })
  const file = await hr.files.upload(new Blob(['%PDF-1.4 contract'], { type: 'application/pdf' }), { collection: 'uploads', field: 'file', name: 'contract.pdf' })
  await hr.action('attachUpload', { step: first!.id, item: 'scan', file })
  await hr.action('closeRun', { run: runs[0]!, reason: 'Started elsewhere' })
  await settle()
  return { core, runs, step: first! }
}

const left = async (run: string) => ({
  run: await hr.collection('runs').get(run),
  steps: await hr.collection('steps').list({ where: { run }, limit: 10 }),
})

describe('retention of onboardings (O20)', () => {
  it('[S44] when HR Core reduces a person after the retention period, their closed run expires and goes for good with its steps and uploads; other people’s runs stay', async () => {
    const { core, runs, step } = await twoRuns()
    await core.employees.raise('reduced', core.newHires[0]!)
    await settle()
    expect(await left(runs[0]!)).toEqual({ run: null, steps: [] })
    expect(await hr.collection('uploads').list({ where: { step: step.id }, limit: 5 })).toEqual([])
    expect(await hr.collection('uploads').list({ deleted: true, where: { step: step.id }, limit: 5 })).toEqual([])
    expect(await hr.collection('runs').list({ deleted: true, where: { employee: core.newHires[0]! }, limit: 5 })).toEqual([])
    expect((await left(runs[1]!)).steps).toHaveLength(2)
  })

  it('[S45] when HR Core erases a hire entered by mistake, the open run goes for good; nobody but the app expires a run', async () => {
    const { core, runs } = await twoRuns()
    await expect(hr.collection('runs').transition(runs[0]!, 'expire')).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').collection('runs').transition(runs[0]!, 'expire')).rejects.toBeTruthy()
    await core.employees.raise('erased', core.newHires[1]!)
    await settle()
    expect(await left(runs[1]!)).toEqual({ run: null, steps: [] })
    expect((await left(runs[0]!)).run).toMatchObject({ state: 'closed' })
  })

  it('[S95] when HR Core erases a person, their payroll form and what they entered go with the run, and the reminders that named their steps are taken back (OPEN-263)', async () => {
    const core = await hrCore([{ start: day(5), country: 'DE' }])
    const payroll = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Payroll details')), items: [{ key: 'entered', type: 'detail', label: all('Entered'), required: true, target: 'payroll-data' }] })).id
    const t = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('Erased')), steps: [{ key: 'payroll', step: payroll, responsible: [{ role: 'person' }, { role: 'manager' }], deadline: { anchor: 'start', offset: -1, unit: 'days' } }] })
    const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: t.id })
    await settle()
    const [step] = await hr.collection('steps').list({ where: { run }, limit: 1 })
    expect(await hr.collection('payrollEntries').list({ where: { step: step!.id }, limit: 5 })).toHaveLength(1)
    await hr.triggers.fire('daily')
    await settle()
    const reminded = (await hr.collection('reminders').list({ limit: 100 })).filter((r) => (r.steps as string[]).includes(step!.id))
    expect(reminded.length).toBeGreaterThan(0)

    await core.employees.raise('erased', core.newHires[0]!)
    await settle()
    expect(await left(run)).toEqual({ run: null, steps: [] })
    expect(await hr.collection('payrollEntries').list({ where: { step: step!.id }, limit: 5 })).toEqual([])
    expect(await hr.collection('payrollEntries').list({ deleted: true, where: { step: step!.id }, limit: 5 })).toEqual([])
    expect((await hr.collection('reminders').list({ limit: 100 })).filter((r) => (r.steps as string[]).includes(step!.id))).toEqual([])
  })
})
