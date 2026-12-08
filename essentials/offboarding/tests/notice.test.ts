import { describe, expect, it } from 'vitest'
import { addDays } from '../engine'
import { anchorsOf } from '../server/runs'
import { all, as, day, exitTemplate, hr, hrCore, settle, unique } from './helpers'

type Step = { id: string; key: string; due: string | null }
type Run = { id: string; noticeOn: string | null }

describe('the notice day (OPEN-233)', () => {
  it('takes the day HR Core says the notice was received; a day HR records on the run wins; a sync as the app keeps the day taken over', () => {
    const exit = { anchors: { exit: '2027-01-15', lastWorkingDay: '2027-01-15', notice: '2026-12-11' } }
    expect(anchorsOf(exit, {})).toEqual({ exit: '2027-01-15', lastWorkingDay: '2027-01-15', notice: '2026-12-11' })
    expect(anchorsOf(exit, { noticeOn: '2026-12-12' })).toMatchObject({ notice: '2026-12-12' })
    expect(anchorsOf({ anchors: { exit: '2027-01-15', lastWorkingDay: '2027-01-15' } }, {})).toMatchObject({ notice: null })
    // HR Core masks the day for the app: the day HR's read took over stays.
    expect(anchorsOf({ anchors: { exit: '2027-01-15', lastWorkingDay: '2027-01-15' } }, { anchors: { notice: '2026-12-11' } })).toMatchObject({ notice: '2026-12-11' })
  })

  it('[S64] HR Core shares the notice-received day only with HR, not with the app: the run takes it over when HR opens it or the list, its notice deadlines follow, a sync as the app keeps it, and a day HR records wins', async () => {
    const core = await hrCore([{ exit: day(60), exitType: 'dismissal' }, { exit: day(60), exitType: 'dismissal' }])
    const t = await exitTemplate({ legalEntity: core.de })
    const sue = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('No claim filed')), items: [{ key: 'checked', type: 'checkbox', label: all('Checked'), required: true }] })).id
    const tpl = await hr.collection('templates').get(t.template)
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'sue', step: sue, responsible: [{ role: 'hr' }], deadline: { anchor: 'notice', offset: 3, unit: 'weeks' } }] })
    // As the app reads it: the sensitive day is not there when the run starts.
    for (const ref of core.refs) await core.employments.raise('leaving', ref)
    await settle()
    const runOf = async (i: number) => (await hr.collection('runs').list({ where: { employment: core.refs[i]! }, limit: 1 }))[0]!
    const first = await runOf(0)
    const second = await runOf(1)
    expect((await hr.action<{ run: Run }>('getRun', { run: first.id })).run.noticeOn).toBeNull()

    // HR opens it: read as HR, HR Core gives the day.
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const received = day(-2)
    const shared = await fakeHolder('employment@1', { records: core.records.map((r) => ({ ...r, noticeReceivedOn: received })) })
    const opened = await hr.action<{ run: Run; steps: Step[] }>('getRun', { run: first.id })
    expect(opened.run.noticeOn).toBe(received)
    expect(opened.steps.find((s) => s.key === 'sue')!.due).toBe(addDays(received, 21))
    // The list takes it over for the other run.
    const listed = await hr.action<{ items: Run[] }>('listRuns', { state: 'open' })
    expect(listed.items.find((r) => r.id === second.id)?.noticeOn).toBe(received)
    // A member reads no runs and takes nothing over.
    expect((await as('employee').action<{ items: Run[] }>('listRuns', {})).items.find((r) => r.id === first.id)).toBeUndefined()

    // HR Core's change reaches the run as the app, which sees no day again: the day taken over stays.
    await shared.remove()
    await fakeHolder('employment@1', { records: core.records })
    await core.employments.raise('changed', core.refs[0]!)
    await settle()
    expect((await hr.action<{ run: Run }>('getRun', { run: first.id })).run.noticeOn).toBe(received)

    // A day HR records wins over HR Core's.
    await fakeHolder('employment@1', { records: core.records.map((r) => ({ ...r, noticeReceivedOn: received })) })
    await hr.action('setNotice', { run: first.id, on: day(-1) })
    expect((await hr.action<{ run: Run }>('getRun', { run: first.id })).run.noticeOn).toBe(day(-1))
  })
})
