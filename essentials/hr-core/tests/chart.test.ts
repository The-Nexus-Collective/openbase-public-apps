import { describe, expect, it } from 'vitest'
import { applyTeamChanges } from '../server/chart'
import type { Ctx } from '../server/model'
import { allCards, peopleChart, pictureAccounts, spotlight, teamChart, type ChartPerson } from '../shared/org-tree'
import { as, day, hire, hr, people as accounts, personOf, settle, unique } from './helpers'

type Chart = { date: string; people: ChartPerson[]; teams: { id: string; name: string; parent: string | null }[]; placeholders: { id: string; title: string }[] }

const member = as('member')

const person = (id: string, manager: string | null, extra: Partial<ChartPerson> = {}): ChartPerson => ({ id, name: id, account: null, manager, jobTitle: null, team: null, location: null, relationship: null, hidden: false, ...extra })

describe('the org chart', () => {
  it('[S94] the chart shows people under their manager or teams in their tree; hidden cards leave, their reports move up', () => {
    const people = [person('ceo', null), person('board', 'ceo', { hidden: true }), person('cfo', 'board', { team: 'fin' }), person('dev', 'cfo', { team: 'fin' })]
    const tree = peopleChart(people, [{ id: 'p1', title: 'Controller', open: true, manager: 'cfo', team: 'fin', note: null }])
    expect(tree.map((c) => c.id)).toEqual(['ceo'])
    expect(tree[0]?.children.map((c) => c.id)).toEqual(['cfo'])
    expect(tree[0]?.children[0]?.children.map((c) => [c.id, c.kind])).toEqual([
      ['dev', 'person'],
      ['placeholder:p1', 'open'],
    ])
    expect(allCards(tree).some((c) => c.id === 'board')).toBe(false)
    expect(allCards(spotlight(tree, 'dev')).map((c) => c.id)).toEqual(['ceo', 'cfo', 'dev'])
    const teams = teamChart(
      [
        { id: 'fin', name: 'Finance', kind: 'department', parent: null, lead: 'cfo' },
        { id: 'acc', name: 'Accounting', kind: 'team', parent: 'fin', lead: null },
      ],
      people,
    )
    expect(teams[0]).toMatchObject({ id: 'fin', members: 2, jobTitle: 'cfo' })
    expect(teams[0]?.children.map((c) => c.id)).toEqual(['acc'])
  })

  it('[S95] everyone reads the chart of today with locations; HR takes cards out and adds open positions', async () => {
    const location = await hr.action<{ id: string }>('saveLocation', { name: unique('Chart Office'), country: 'DE' })
    const boss = await hire({ firstName: 'Bert', lastName: unique('Board'), startDate: day(-100), location: location.id })
    const report = await hire({ firstName: 'Rita', lastName: unique('Report'), startDate: day(-100), manager: boss.employee })
    await hr.action('updatePerson', { employee: boss.employee, hiddenInOrgChart: true })
    const open = await hr.action<{ id: string }>('savePlaceholder', { title: unique('Senior Developer'), manager: boss.employee })
    await expect(member.action('savePlaceholder', { title: 'Nope' })).rejects.toMatchObject({ status: 403 })
    await settle()
    const chart = await member.action<Chart>('orgChart', {})
    expect(chart.people.find((p) => p.id === boss.employee)).toMatchObject({ hidden: true, location: location.id })
    expect(chart.people.find((p) => p.id === report.employee)?.manager).toBe(boss.employee)
    expect(chart.placeholders.map((x) => x.id)).toContain(open.id)
    await expect(member.action('orgChart', { date: day(30) })).rejects.toMatchObject({ status: 403 })
    await hr.action('deletePlaceholder', { placeholder: open.id })
    await hr.action('updatePerson', { employee: boss.employee, hiddenInOrgChart: false })
  })

  it('[S96] HR plans a restructuring and a move from a date and sees the chart of that day; the daily run applies it on its day', async () => {
    const sales = await hr.action<{ id: string }>('saveTeam', { name: unique('Sales'), kind: 'department' })
    const field = await hr.action<{ id: string }>('saveTeam', { name: unique('Field Sales'), kind: 'team' })
    const made = await hire({ firstName: 'Mo', lastName: unique('Mover'), startDate: day(-100) })
    await hr.action('assign', { employment: made.id, validFrom: day(20), team: field.id })
    await expect(hr.action('planTeamChange', { team: field.id, validFrom: day(0), parent: sales.id })).rejects.toMatchObject({ status: 400 })
    await hr.action('planTeamChange', { team: field.id, validFrom: day(10), parent: sales.id, name: unique('Field') })
    await expect(hr.action('planTeamChange', { team: sales.id, validFrom: day(15), parent: field.id })).rejects.toMatchObject({ status: 400 })
    const now = await hr.action<Chart>('orgChart', {})
    expect(now.teams.find((x) => x.id === field.id)?.parent).toBeNull()
    const then = await hr.action<Chart>('orgChart', { date: day(25) })
    expect(then.teams.find((x) => x.id === field.id)?.parent).toBe(sales.id)
    expect(then.people.find((p) => p.id === made.employee)?.team).toBe(field.id)
    const extra = await hr.action<{ id: string }>('planTeamChange', { team: sales.id, validFrom: day(40), name: unique('Sales later') })
    await hr.action('cancelTeamChange', { change: extra.id })
    expect((await hr.action<Chart>('orgChart', { date: day(45) })).teams.find((x) => x.id === sales.id)?.name).not.toBe('Sales later')


    // The daily run on the day: kept in memory, as it can run on any day.
    const rows: Record<string, Record<string, unknown>[]> = {
      teams: [
        { id: 't1', name: 'Sales', parent: null, lead: null },
        { id: 't2', name: 'Field', parent: null, lead: null },
      ],
      teamChanges: [
        { id: 'c1', team: 't2', validFrom: '2031-01-01', name: 'Field Sales', parent: 't1', lead: 'p1', applied: false },
        { id: 'c2', team: 't1', validFrom: '2031-02-01', name: 'Sales', parent: 't2', lead: null, applied: false },
      ],
    }
    const matches = (r: Record<string, unknown>, where: Record<string, unknown> = {}) => Object.entries(where).every(([k, v]) => r[k] === v)
    const ctx = {
      db: {
        collection: (name: string) => ({
          list: async (q: { where?: Record<string, unknown>; limit?: number; offset?: number } = {}) => (rows[name] ?? []).filter((r) => matches(r, q.where)).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50)),
          update: async (id: string, patch: Record<string, unknown>) => Object.assign((rows[name] ?? []).find((r) => r.id === id)!, patch),
        }),
      },
    } as unknown as Ctx
    expect(await applyTeamChanges(ctx, '2030-12-31')).toBe(0)
    expect(await applyTeamChanges(ctx, '2031-02-01')).toBe(1)
    expect(rows.teams![1]).toMatchObject({ name: 'Field Sales', parent: 't1', lead: 'p1' })
    // Sales inside Field inside Sales would be a loop: that change waits.
    expect(rows.teamChanges![1]?.applied).toBe(false)
  })

  it('[S200] the chart draws the account picture for people with a linked account, initials for everyone else', () => {
    const people = [person('ceo', null, { account: 'acc-ceo' }), person('cfo', 'ceo', { account: 'acc-cfo', hidden: true }), person('dev', 'ceo'), person('ops', 'ceo', { account: 'acc-ceo' })]
    const tree = peopleChart(people, [{ id: 'p1', title: 'Controller', open: true, manager: 'ceo', team: null, note: null }])
    expect(pictureAccounts(tree)).toEqual(['acc-ceo'])
    const teams = teamChart([{ id: 'fin', name: 'Finance', kind: 'department', parent: null, lead: 'ceo' }], people)
    expect(teams[0]?.account).toBe('acc-ceo')
    expect(pictureAccounts(teams)).toEqual([])
  })

  it('[S201] the chart everyone reads names the account linked to each person, so the canvas can ask for their picture', async () => {
    const linked = await personOf('colleague')
    const plain = await hire({ firstName: 'Nora', lastName: unique('Nolink'), startDate: day(-30) })
    await settle()
    const chart = await member.action<Chart>('orgChart', {})
    expect(chart.people.find((p) => p.id === linked.employee)?.account).toBe(accounts.colleague.id)
    expect(chart.people.find((p) => p.id === plain.employee)?.account).toBeNull()
    expect(pictureAccounts(peopleChart(chart.people))).toContain(accounts.colleague.id)
  })
})
