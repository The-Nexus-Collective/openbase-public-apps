import { OpenBaseError } from '@openbase/app-sdk/server'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { shiftMonth } from '../shared/close'
import { FALLBACK_ZONE, localDay } from '../shared/day'
import { monthText } from '../shared/strings'
import { legalEntityByRef } from '../server/master'
import type { Ctx } from '../server/model'
import { as, hr, hrCore, id, people, settle } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>

type Request = { subject: string; title: string; titles: Record<string, string>; summary: { label: string; labels?: Record<string, string>; value: string }[]; fallback: { mode: string; sources: { person: string }[] }[] }

beforeAll(async () => {
  job = await hrCore()
  // Payroll per country: the manager does the sp. z o.o., the member the GmbH; neither has a payroll role.
  await hr.action('saveTeam', { legalEntity: job.pl, kind: 'payroll', people: [people.manager.id] })
  await hr.action('saveTeam', { legalEntity: job.de, kind: 'payroll', people: [people.member.id] })
  await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2026-01-01', fourEyes: true })
})

// The test files share one environment and HR Core's refs: the teams go again, so other files see payroll as before.
afterAll(async () => {
  for (const legalEntity of [job.pl, job.de]) await hr.action('saveTeam', { legalEntity, kind: 'payroll', people: [] })
  await settle()
})

/** Closes a month of the sp. z o.o. with four eyes: the admin submits, the Approvals app approves for the manager. Answers what Approvals was asked. */
async function closeWithFourEyes(month: string): Promise<Request> {
  const request = id()
  const holder = await fakeHolder('approval@1', { records: [], answers: { request: { result: { id: request, state: 'pending' } } } })
  const asked = await hr.action<{ id: string; state: string }>('closeMonth', { legalEntity: job.pl, month })
  expect(asked.state).toBe('inApproval')
  await settle()
  const sent = (await holder.calls()).filter((c) => c.action === 'request').at(-1)?.input as Request | undefined
  expect(await hr.collection('closes').get(asked.id)).toMatchObject({ state: 'inApproval', approval: expect.stringContaining(request) })
  const approved = await fakeHolder('approval@1', { records: [{ id: request, subject: people.admin.id, kind: 'payroll-close', title: 'Close', target: `close:${asked.id}`, decidedBy: people.manager.id }] })
  await approved.raise('approved', request)
  await settle()
  expect(await hr.collection('closes').get(asked.id)).toMatchObject({ state: 'closed', closedBy: people.manager.id })
  return sent!
}

describe('a legal entity closes and exports month after month (OPEN-240, OPEN-242, OPEN-251)', () => {
  it('[S82] OPEN-242: the reminder reaches payroll of the month’s own legal entity, not the other country’s', async () => {
    const today = localDay(FALLBACK_ZONE)
    if (Number(today.slice(8, 10)) > 28) return
    for (const legalEntity of [job.de, job.pl]) await hr.action('saveSettings', { legalEntity, validFrom: `${today.slice(0, 7)}-01`, reminderDay: Number(today.slice(8, 10)), ...(legalEntity === job.pl ? { fourEyes: true } : {}) })
    await hr.triggers.fire('remindClose')
    await settle()
    const titles = async (who: 'manager' | 'member') => (await as(who).notifications.list({ limit: 100 })).items.map((n) => String((n as { title?: unknown }).title ?? ''))
    const manager = await titles('manager')
    const member = await titles('member')
    // Each in their own language: the test manager reads German, the member English.
    const last = shiftMonth(today.slice(0, 7), -1)
    expect(manager.some((t) => t.startsWith(`${monthText(last, 'de')} von Acme sp. z o.o.`))).toBe(true)
    expect(manager.some((t) => t.includes('Acme GmbH'))).toBe(false)
    expect(member.some((t) => t.startsWith(`${monthText(last, 'en')} of Acme GmbH`))).toBe(true)
    expect(member.some((t) => t.includes('Acme sp. z o.o.'))).toBe(false)
  })

  it('[S81] OPEN-240: two months in a row close with four eyes and export, the second as well as the first', async () => {
    for (const month of ['2026-09', '2026-10']) {
      const sent = await closeWithFourEyes(month)
      // OPEN-242: the second pair of eyes is the legal entity's payroll team, not every payroll person of the company.
      expect(sent.fallback[0]?.sources.map((s) => s.person)).toEqual([people.manager.id])
      const made = await Promise.all((['readable', 'month-file'] as const).map((kind) => hr.action('makeExport', { legalEntity: job.pl, month, kind })))
      for (const one of made) expect(one).toMatchObject({ status: 'final' })
      expect((await hr.action<{ data: { state: string } }>('monthOverview', { legalEntity: job.pl, month })).data.state).toBe('closed')
    }
    const months = (await hr.action<{ items: { month: string; state: string }[] }>('closeList', { legalEntity: job.pl })).items
    expect(months.filter((m) => ['2026-09', '2026-10'].includes(m.month)).every((m) => m.state === 'closed')).toBe(true)
    // The month after closes too: nothing the first closes left behind stops it.
    await closeWithFourEyes('2026-11')
  })

  it('[S83] OPEN-251: the approval names the month in each approver’s language', async () => {
    const sent = await closeWithFourEyes('2026-08')
    expect(sent.title).toBe('Close payroll: Acme sp. z o.o., August 2026')
    expect(sent.titles.de).toBe('Lohnabrechnung abschließen: Acme sp. z o.o., August 2026')
    expect(sent.titles.pl).toMatch(/^Zamknięcie listy płac: Acme sp\. z o\.o\., sierpień 2026$/)
    expect(Object.keys(sent.titles).sort()).toEqual(['de', 'en', 'nb', 'pl'])
    expect(sent.summary.map((l) => l.labels?.pl)).toEqual(expect.arrayContaining([expect.any(String)]))
    expect(sent.summary.every((l) => l.labels && Object.keys(l.labels).length === 4)).toBe(true)
  })
})

describe('reading a legal entity from HR Core (OPEN-240)', () => {
  const ref = 'legal-entity@1:00000000-0000-4000-9000-00000000aaaa:00000000-0000-4000-9000-00000000bbbb'
  const item = { ref, format: 'legal-entity@1', state: null, name: 'Acme sp. z o.o.', country: 'pl' }
  const ctxOf = (formats: { get: (ref: string) => Promise<unknown>; list: () => Promise<unknown> }) => ({ formats }) as unknown as Ctx

  it('finds it by get, and by the list when get answers nothing', async () => {
    expect(await legalEntityByRef(ctxOf({ get: async () => item, list: async () => ({ items: [] }) }), ref)).toEqual({ ref, name: 'Acme sp. z o.o.', country: 'PL' })
    expect(await legalEntityByRef(ctxOf({ get: async () => null, list: async () => ({ items: [item], next: null }) }), ref)).toMatchObject({ ref, country: 'PL' })
    expect(await legalEntityByRef(ctxOf({ get: async () => null, list: async () => ({ items: [], next: null }) }), ref)).toBeNull()
  })

  it('a refusal means not shared; any other failure says what HR Core answered instead of "not found"', async () => {
    const refused = async () => {
      throw new OpenBaseError(403, 'forbidden', 'not yours')
    }
    expect(await legalEntityByRef(ctxOf({ get: refused, list: refused }), ref)).toBeNull()
    const down = async () => {
      throw new OpenBaseError(503, 'unavailable', 'too many clients already')
    }
    await expect(legalEntityByRef(ctxOf({ get: down, list: async () => ({ items: [item] }) }), ref)).rejects.toMatchObject({ status: 503, message: expect.stringContaining('too many clients already') })
    const broken = async () => {
      throw new Error('socket hang up')
    }
    await expect(legalEntityByRef(ctxOf({ get: broken, list: async () => ({ items: [item] }) }), ref)).rejects.toMatchObject({ status: 503, message: expect.stringContaining('socket hang up') })
  })
})
