import { describe, expect, it } from 'vitest'
import { all, as, day, exitTemplate, hr, hrCore, settle, unique } from './helpers'

type Check = { code: string; state: 'ok' | 'open' | 'unknown'; until?: string; needs?: string }
type Checks = { checks: Check[]; blocking: string[]; claimEnd: string | null }
const states = (c: Checks) => Object.fromEntries(c.checks.map((x) => [x.code, x.state]))

/** A German dismissal at a legal entity with a works council, of a person HR Core says is severely disabled; the hand-over is done. */
async function dismissing(opts: { severe?: boolean; exitType?: string; worksCouncil?: boolean } = {}) {
  const core = await hrCore([{ exit: day(60), exitType: opts.exitType ?? 'dismissal', worksCouncil: opts.worksCouncil ?? true }])
  const { fakeHolder } = await import('@openbase/app-sdk/testing')
  await fakeHolder('employment@1', { records: core.records, answers: { severeDisability: { result: { employment: core.refs[0], on: day(0), severe: opts.severe ?? true } } } })
  const t = await exitTemplate({ legalEntity: core.de })
  const sue = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('No claim filed')), items: [{ key: 'checked', type: 'checkbox', label: all('Checked'), required: true }] })).id
  const tpl = await hr.collection('templates').get(t.template)
  await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'sue', step: sue, responsible: [{ role: 'hr' }], deadline: { anchor: 'notice', offset: 3, unit: 'weeks' } }] })
  await core.employments.raise('leaving', core.refs[0]!)
  await settle()
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  return { core, run: run! }
}

const doneHandover = async (run: string) => {
  const d = await hr.action<{ steps: { id: string; key: string }[] }>('getRun', { run })
  await hr.action('completeStep', { step: d.steps.find((s) => s.key === 'handover')!.id, answers: { on: day(0) } })
}

describe('stop checks before "Dismissal sent" (OD18–OD20)', () => {
  it('[S29] a dismissal waits for the works council and the integration office; facts nobody can tell need HR’s reason; the notice on paper sets the three weeks to sue', async () => {
    const { run } = await dismissing()
    await doneHandover(run.id)
    await expect(as('manager').action('stopChecks', { run: run.id })).rejects.toMatchObject({ status: 403 })
    const first = await hr.action<Checks>('stopChecks', { run: run.id })
    expect(states(first)).toEqual({ 'de.OD19.worksCouncil': 'open', 'de.OD20.severeDisability': 'open', 'de.OD20.maternity': 'unknown', 'de.OD20.parentalLeave': 'unknown' })
    const send = { run: run.id, signedOnPaper: true, sentOn: day(0), how: 'handedOver', deliveredOn: day(0) }
    await expect(hr.action('recordDismissal', send)).rejects.toMatchObject({ status: 409, issues: ['de.OD19.worksCouncil', 'de.OD20.severeDisability'] })
    await hr.action('recordHearing', { run: run.id, heardOn: day(-2), kind: 'ordinary', answer: 'none' })
    expect((await hr.action<Checks>('stopChecks', { run: run.id })).checks.find((c) => c.code === 'de.OD19.worksCouncil')).toMatchObject({ state: 'open', until: day(5) })
    await hr.action('recordHearing', { run: run.id, heardOn: day(-2), kind: 'ordinary', answer: 'concerns', answerOn: day(-1) })
    await hr.action('recordConsent', { run: run.id, kind: 'severeDisability', on: day(-1) })
    await expect(hr.action('recordDismissal', send)).rejects.toMatchObject({ status: 400, issues: ['de.OD20.maternity', 'de.OD20.parentalLeave'] })
    const reasons = { 'de.OD20.maternity': 'The person told HR in writing there is none', 'de.OD20.parentalLeave': 'No parental leave was requested' }
    await expect(hr.action('recordDismissal', { ...send, signedOnPaper: false, reasons })).rejects.toMatchObject({ status: 400 })
    const done = await hr.action<{ claimEnd: string }>('recordDismissal', { ...send, reasons })
    expect(done.claimEnd).toBe(day(21))
    const fresh = await hr.collection('runs').get(run.id)
    expect(fresh).toMatchObject({ noticeOn: day(0), dismissal: { sentOn: day(0), deliveredOn: day(0), how: 'handedOver', claimEnd: day(21), reasons } })
    const d = await hr.action<{ steps: { key: string; due: string | null }[] }>('getRun', { run: run.id })
    expect(d.steps.find((s) => s.key === 'sue')?.due).toBe(day(21))
  })

  it('[S30] blocking steps hold every exit’s notice; a resignation has no stop checks', async () => {
    const { run } = await dismissing({ exitType: 'resignation', severe: false })
    expect(await hr.action<Checks>('stopChecks', { run: run.id })).toMatchObject({ checks: [], blocking: ['handover'] })
    await expect(hr.action('recordDismissal', { run: run.id, signedOnPaper: true, sentOn: day(0), how: 'registeredMail' })).rejects.toMatchObject({ status: 409, issues: ['handover'] })
    await doneHandover(run.id)
    expect(await hr.action('recordDismissal', { run: run.id, signedOnPaper: true, sentOn: day(0), how: 'registeredMail' })).toMatchObject({ claimEnd: null })
  })

  it('[S31] only HR records the hearing and consents; the consents and the dismissal stay HR’s even once the leaver sees the run', async () => {
    const { run } = await dismissing()
    await expect(as('manager').action('recordHearing', { run: run.id, heardOn: day(0), kind: 'ordinary', answer: 'none' })).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').action('recordConsent', { run: run.id, kind: 'severeDisability', on: day(0) })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('recordHearing', { run: run.id, heardOn: day(0), kind: 'ordinary', answer: 'agreed' })).rejects.toMatchObject({ status: 400 })
    await hr.action('recordConsent', { run: run.id, kind: 'severeDisability', on: day(-1) })
    await hr.action('releaseRun', { run: run.id })
    const seen = await as('employee').action<{ run: { consents: unknown; dismissal: unknown } }>('getRun', { run: run.id })
    expect(seen.run).toMatchObject({ consents: null, dismissal: null })
    const [own] = await as('employee').collection('runs').list({ where: { id: run.id }, limit: 1 })
    expect(own?.consents ?? null).toBeNull()
    expect((await hr.collection('runs').get(run.id))?.consents).toEqual({ severeDisability: day(-1) })
    await hr.action('recordConsent', { run: run.id, kind: 'severeDisability', on: null })
    expect((await hr.collection('runs').get(run.id))?.consents).toEqual({})
  })

  it('[S32] without a works council and with HR Core saying no severe disability, only the facts nobody can tell remain', async () => {
    const { run } = await dismissing({ worksCouncil: false, severe: false })
    expect(states(await hr.action<Checks>('stopChecks', { run: run.id }))).toEqual({ 'de.OD20.maternity': 'unknown', 'de.OD20.parentalLeave': 'unknown' })
  })
})
