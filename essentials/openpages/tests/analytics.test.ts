import { beforeAll, describe, expect, it } from 'vitest'
import { fresh, summarize } from '../server/analytics'
import type { Analytics } from '../server/analytics'
import { as, people } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }

const admin = as('admin')
const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')
const member = as('member')

const NOW = Date.parse('2026-11-25T15:00:00.000Z')

let places: Entered = { own: '', company: null }
beforeAll(async () => {
  places = await employee.action<Entered>('enter', {})
})

const create = async (title: string, parent = places.own) => (await employee.action<Made>('createPage', { parent, title })).id

describe('who viewed a page, counted by day', () => {
  it('fills every day of the span, counts each person once a day and lists the people who viewed last first', () => {
    const rows = [
      { person: 'p1', day: '2026-11-25', at: '2026-11-25T09:00:00.000Z' },
      { person: 'p2', day: '2026-11-25', at: '2026-11-25T12:00:00.000Z' },
      { person: 'p1', day: '2026-11-20', at: '2026-11-20T08:00:00.000Z' },
      { person: 'p3', day: '2026-09-01', at: '2026-09-01T08:00:00.000Z' },
    ]
    const month = summarize(rows, 30, NOW, true)
    expect(month.days).toHaveLength(30)
    expect(month.days[0]!.day).toBe('2026-10-27')
    expect(month.days.at(-1)).toEqual({ day: '2026-11-25', viewers: 2 })
    expect(month.days.find((d) => d.day === '2026-11-20')).toEqual({ day: '2026-11-20', viewers: 1 })
    expect([month.views, month.viewers]).toEqual([3, 2])
    expect(month.people).toEqual([
      { person: 'p2', at: '2026-11-25T12:00:00.000Z', days: 1 },
      { person: 'p1', at: '2026-11-25T09:00:00.000Z', days: 2 },
    ])
    const quarter = summarize(rows, 90, NOW, true)
    expect([quarter.days.length, quarter.views, quarter.viewers]).toEqual([90, 4, 3])
    expect(summarize(rows, 30, NOW, false).people).toEqual([])
  })

  it('counts a view within five minutes of the last one with it', () => {
    expect(fresh('2026-11-25T14:56:00.000Z', NOW)).toBe(true)
    expect(fresh('2026-11-25T14:55:00.000Z', NOW)).toBe(false)
    expect(fresh('not a time', NOW)).toBe(false)
  })
})

describe('page analytics', () => {
  const order = async (page: string) => (await employee.action<Analytics>('pageAnalytics', { page })).people.map((p) => p.person)

  async function visited(twice = false) {
    const page = await create('Quarterly Numbers')
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id], editors: [people.manager.id] })
    await colleague.action('visit', { page })
    if (twice) await colleague.action('visit', { page })
    await manager.action('visit', { page })
    return page
  }

  it('counts who opens a page and shows it only to people who may change the page', async () => {
    const page = await visited(true)

    const [seen, quarter] = await Promise.all([
      employee.action<Analytics>('pageAnalytics', { page, days: 30 }),
      manager.action<Analytics>('pageAnalytics', { page, days: 90 }),
      expect(colleague.action('pageAnalytics', { page })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('pageAnalytics', { page })).rejects.toMatchObject({ status: 404 }),
      expect(member.collection('pageViews').list({ where: { page } })).resolves.toEqual([]),
      expect(colleague.collection('pageViews').insert({ page, person: people.colleague.id, day: '2026-01-01', at: new Date().toISOString() })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    expect(seen.span).toBe(30)
    expect(seen.days).toHaveLength(30)
    expect([seen.views, seen.viewers]).toEqual([2, 2])
    expect(seen.days.at(-1)).toMatchObject({ viewers: 2 })
    expect(seen.people.map((p) => [p.person, p.days])).toEqual([
      [people.manager.id, 1],
      [people.colleague.id, 1],
    ])
    expect(seen.history).toEqual({ page: true, workspace: true, admin: false, mine: true })
    expect(quarter.days).toHaveLength(90)
  })

  it('keeps the views from people who may only read the page, also through the data API', async () => {
    const page = await visited()
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id, people.member.id], editors: [people.manager.id] })
    const [memberViews, colleagueViews, managerViews, analytics] = await Promise.all([
      member.collection('pageViews').list({ where: { page } }),
      colleague.collection('pageViews').list({ where: { page } }),
      manager.collection('pageViews').list({ where: { page } }),
      employee.action<Analytics>('pageAnalytics', { page }),
      expect(member.action('pageAnalytics', { page })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(memberViews).toEqual([])
    expect(colleagueViews.map((v) => v.person)).toEqual([people.colleague.id])
    expect(managerViews.map((v) => v.person).sort()).toEqual([people.colleague.id, people.manager.id].sort())
    expect(analytics.viewers).toBe(2)
  })

  it('keeps no views and shows nobody while view history is off for the page', async () => {
    const page = await visited()
    const [, off] = await Promise.all([
      expect(colleague.action('setViewHistory', { page, on: false })).rejects.toMatchObject({ status: 403 }),
      manager.action('setViewHistory', { page, on: false }),
    ])
    expect(off).toEqual({ page, on: false })
    await colleague.action('visit', { page })
    const hidden = await employee.action<Analytics>('pageAnalytics', { page })
    expect([hidden.views, hidden.people, hidden.history.page]).toEqual([2, [], false])
  })

  it('shows the people again once view history is back on for the page', async () => {
    const page = await visited()
    await manager.action('setViewHistory', { page, on: false })
    await employee.action('setViewHistory', { page, on: true })
    expect(await order(page)).toEqual([people.manager.id, people.colleague.id])
  })

  it('lists the person who viewed last first, a view within minutes of their last one counting with it', async () => {
    const page = await visited()
    await employee.action('visit', { page })
    await colleague.action('visit', { page })
    const seen = await employee.action<Analytics>('pageAnalytics', { page })
    expect(seen.people.map((p) => p.person)).toEqual([people.employee.id, people.manager.id, people.colleague.id])
    expect([seen.views, seen.viewers]).toEqual([3, 3])
  })

  it('lets only workspace admins turn view history off for every page', async () => {
    const page = await create('Quarterly Numbers', places.company ?? places.own)
    await Promise.all([manager.action('visit', { page }), expect(employee.action('setWorkspaceViewHistory', { on: false })).rejects.toMatchObject({ status: 403 })])
    await colleague.action('visit', { page })
    await admin.action('setWorkspaceViewHistory', { on: false })
    try {
      await manager.action('visit', { page })
      const off = await employee.action<Analytics>('pageAnalytics', { page })
      expect([off.views, off.people, off.history]).toEqual([2, [], { page: true, workspace: false, admin: false, mine: true }])
    } finally {
      expect(await admin.action('setWorkspaceViewHistory', { on: true })).toEqual({ on: true })
    }
    expect(await order(page)).toEqual([people.colleague.id, people.manager.id])
  })
})

describe('faces at the top of a page', () => {
  it('shows who else opened the page lately, newest first, to people who may change it, and nobody to readers', async () => {
    const page = await create('Stand-up Notes')
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id], editors: [people.manager.id] })
    await Promise.all([colleague.action('visit', { page }), employee.action('visit', { page })])
    await manager.action('visit', { page })
    const [seen, reader] = await Promise.all([
      employee.action<{ visitors: { person: string; at: string }[] }>('pageSide', { page }),
      colleague.action<{ visitors: unknown[] }>('pageSide', { page }),
    ])
    expect(seen.visitors.map((p) => p.person)).toEqual([people.manager.id, people.colleague.id])
    expect(reader.visitors).toEqual([])
  })

  it('gives the same faces with the rest of what sits beside the page in one read, and refuses someone who may not read it', async () => {
    const page = await create('Planning Notes')
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id], editors: [people.manager.id] })
    await manager.action('visit', { page })
    type Side = { synced: unknown[]; copies: unknown[]; suggestions: unknown[]; visitors: { person: string }[] }
    const [mine, reader] = await Promise.all([
      employee.action<Side>('pageSide', { page }),
      colleague.action<Side>('pageSide', { page }),
      expect(member.action('pageSide', { page })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(mine).toEqual({ synced: [], copies: [], suggestions: [], visitors: [expect.objectContaining({ person: people.manager.id })] })
    expect(reader.visitors).toEqual([])
  })

  it('shows nobody to someone who may comment on the page but not change it', async () => {
    const page = await create('Retro Notes')
    await employee.action('sharePage', { id: page, commenters: [people.colleague.id], editors: [people.manager.id] })
    await Promise.all([colleague.action('visit', { page }), manager.action('visit', { page })])
    const [commenter, editor] = await Promise.all([
      colleague.action<{ visitors: unknown[] }>('pageSide', { page }),
      manager.action<{ visitors: { person: string }[] }>('pageSide', { page }),
      expect(member.action('pageSide', { page })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(commenter.visitors).toEqual([])
    expect(editor.visitors.map((p) => p.person)).toEqual([people.colleague.id])
  })
})

describe('each reader\'s own view history, and who edited a page', () => {
  it('leaves a reader who hides their view history out of the viewers, still counting their views', async () => {
    const page = await create('Hiring Plan')
    const [, shown] = await Promise.all([employee.action('sharePage', { id: page, viewers: [people.colleague.id, people.manager.id] }), colleague.action('myViewHistory', {})])
    expect(shown).toEqual({ shown: true })
    expect(await colleague.action('setMyViewHistory', { shown: false })).toEqual({ shown: false })
    try {
      await Promise.all([
        expect(colleague.action('myViewHistory', {})).resolves.toEqual({ shown: false }),
        colleague.action('visit', { page }),
        manager.action('visit', { page }),
        expect(colleague.collection('viewerSettings').insert({ person: people.manager.id, hidden: true })).rejects.toMatchObject({ status: expect.any(Number) }),
      ])
      const seen = await employee.action<Analytics>('pageAnalytics', { page })
      expect([seen.views, seen.viewers, seen.hidden]).toEqual([2, 2, 1])
      expect(seen.people.map((p) => p.person)).toEqual([people.manager.id])
    } finally {
      await colleague.action('setMyViewHistory', { shown: true })
    }
    expect((await employee.action<Analytics>('pageAnalytics', { page })).people.map((p) => p.person).sort()).toEqual([people.colleague.id, people.manager.id].sort())
  })

  it('names who made the page and who changed it last', async () => {
    const page = await create('Editors Page')
    await employee.action('sharePage', { id: page, editors: [people.manager.id] })
    await manager.action('editPage', { id: page, body: 'Written by the manager.' })
    const seen = await employee.action<Analytics>('pageAnalytics', { page })
    expect(seen.editors.createdBy).toBe(people.employee.id)
    expect(seen.editors.recent.map((e) => e.person)).toContain(people.manager.id)
  })
})
