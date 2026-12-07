import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

type Overview = { open: number; late: number; onTrack: number; beforeStart: number; firstWeeks: number; startingSoon: number; closedRecently: number }
type StepRow = { template: string | null; key: string; total: number; done: number; open: number; late: number; doneLate: number; avgDays: number | null }

/** A template with a step already late (due before today) given to a group, and one done step, for an NL hire. */
async function lateRun() {
  const group = (await hr.action<{ id: string }>('saveGroup', { name: all(unique('IT')), members: [] })).id
  const kit = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Kit')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok'), required: true }] })).id
  const card = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Card')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok'), required: true }] })).id
  const core = await hrCore([{ start: day(5), country: 'NL' }])
  const template = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Report')),
    position: 0,
    rules: [{ legalEntity: core.nl }],
    reminders: { lead: 3, every: 2 },
    steps: [
      { key: 'kit', step: kit, responsible: [{ role: 'group', ref: group }], deadline: { anchor: 'start', offset: -10, unit: 'days' } },
      { key: 'card', step: card, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -9, unit: 'days' } },
    ],
  })
  const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: template.id })
  await settle()
  return { group, template: template.id, run, core }
}

describe('HR’s start page, reports and bulk start (§7.2, §8)', () => {
  it('[S60] the start page counts the onboardings the reader may see: open, late, on track, before the start, starting soon', async () => {
    const before = await hr.action<Overview>('overview', {})
    await lateRun()
    const after = await hr.action<Overview>('overview', {})
    expect(after.open).toBe(before.open + 1)
    expect(after.late).toBe(before.late + 1)
    expect(after.beforeStart).toBe(before.beforeStart + 1)
    expect(after.startingSoon).toBe(before.startingSoon + 1)
    expect(after.onTrack + after.late).toBe(after.open)
    const mine = await as('manager').action<Overview>('overview', {})
    expect(mine.open).toBeLessThanOrEqual(after.open)
    expect((await as('colleague').action<Overview>('overview', {})).open).toBeLessThan(after.open)
  })

  it('[S61] the step report shows per template step how many ran, are late now and were done late, and who holds the late steps by group and person', async () => {
    const { group, template, run } = await lateRun()
    const steps = await hr.collection('steps').list({ where: { run }, limit: 10 })
    await hr.action('completeStep', { step: steps.find((s) => s.key === 'card')!.id, answers: { ok: true } })
    await settle()
    const r = await hr.action<{ steps: StepRow[]; groups: { group: string; late: number }[] }>('stepReport', { template })
    expect(r.steps.find((s) => s.key === 'kit')).toMatchObject({ total: 1, open: 1, late: 1 })
    expect(r.steps.find((s) => s.key === 'card')).toMatchObject({ total: 1, done: 1, doneLate: 1, avgDays: 0 })
    expect(r.groups).toEqual([{ group, late: 1 }])
    expect((await hr.collection('templates').get(template))!.reminders).toEqual({ lead: 3, every: 2 })
    await expect(as('manager').action('stepReport', {})).rejects.toMatchObject({ status: 403 })
  })

  it('[S62] HR picks new hires without an onboarding from a list and starts them at once', async () => {
    const core = await hrCore([{ start: day(12), country: 'NL' }, { start: day(14), country: 'NL' }])
    const list = await hr.action<{ items: { employment: string; startDate: string }[] }>('hiresWithoutRun', {})
    expect(list.items.map((i) => i.employment)).toEqual(expect.arrayContaining(core.refs))
    await expect(as('manager').action('hiresWithoutRun', {})).rejects.toMatchObject({ status: 403 })
    const nl = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Desk')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok') }] })).id
    const template = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('Bulk')), position: 0, rules: [{ legalEntity: core.nl }], steps: [{ key: 'desk', step: nl, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } }] })
    const out = await hr.action<{ started: string[] }>('startOnboardings', { employments: core.refs, template: template.id })
    expect(out.started.sort()).toEqual([...core.refs].sort())
    const after = await hr.action<{ items: { employment: string }[] }>('hiresWithoutRun', {})
    expect(after.items.map((i) => i.employment)).not.toEqual(expect.arrayContaining([core.refs[0]]))
    await settle()
  })
})
