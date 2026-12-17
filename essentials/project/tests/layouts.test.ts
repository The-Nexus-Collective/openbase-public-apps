import { describe, expect, it } from 'vitest'
import { closedSince, type Space, type TaskList } from '../shared/project'
import { visibilityQuery } from '../src/visibility'
import { calendarQuery, mergePages, pageRequest, PAGE, SPAN } from '../src/task-pages'
import { groupEstimate, groupList, taskQuery, viewState } from '../src/project'

describe('show all in list', () => {
  it.each(['small', '-'])('preserves the estimate %s and the daily scope when drilling down', (estimate) => {
    const view = viewState(null)
    view.filters.label = 'release'
    const column = { by: 'stage', id: 'todo' } as const
    const lane = { by: 'estimate', id: estimate } as const
    const list = groupList(view, column, lane)
    expect(taskQuery('space', list, groupEstimate(column, lane))).toEqual({ space: 'space', stage: 'todo', estimate, label: 'release' })
    expect(list.filters).not.toHaveProperty('estimate')
  })
  it('keeps the stage, priority lane and unrelated filters', () => {
    const view = viewState(null)
    view.filters.label = 'release'
    view.filters.priority = ['1', '3']
    const list = groupList(view, { by: 'stage', id: 'todo' }, { by: 'priority', id: '1' })
    expect(taskQuery('space', list)).toMatchObject({ stage: 'todo', priority: 1, label: 'release' })
    expect(list.display).toMatchObject({ layout: 'list', by: 'none', sub: 'none' })
    expect(view.filters.priority).toEqual(['1', '3'])
  })
})

it.each([['-', 'a'], ['a', '-']])('combines assignees in either order: %s then %s', (one, two) => {
  const view = viewState(null)
  view.filters.assignee = [one, two, 'b']
  expect(taskQuery('space', view)).toMatchObject({ assignee: ['a', 'b'], unassigned: true })
})

it('intersects the visible calendar with inclusive due dates and handles navigation and clearing', () => {
  const range = { from: '2026-03-01', to: '2026-03-31' }
  const filter = { dueFrom: '2026-03-20', dueBy: '2026-03-25', label: 'release' }
  expect(calendarQuery(filter, range)).toMatchObject(filter)
  expect(calendarQuery(filter, { ...range, to: filter.dueFrom })).toMatchObject({ dueFrom: filter.dueFrom, dueBy: filter.dueFrom })
  expect(calendarQuery(filter, { ...range, from: filter.dueBy })).toMatchObject({ dueFrom: filter.dueBy, dueBy: filter.dueBy })
  expect(calendarQuery(filter, { from: '2026-04-01', to: '2026-04-30' })).toBeNull()
  expect(calendarQuery({}, range)).toMatchObject({ dueFrom: range.from, dueBy: range.to })
})

it.each(['board', 'list', 'spreadsheet'] as const)('keeps daily visibility through Show all and %s paging', (layout) => {
  const view = viewState(null)
  const list = groupList(view, { by: 'priority', id: '1' })
  const choice = { closedWindow: '7', showCancelled: true } as const
  const query = { ...taskQuery('space', list), ...visibilityQuery(undefined, choice, false, layout) }
  for (const index of [0, 1, 2]) {
    const input = pageRequest(query, PAGE, index)
    expect(input).toMatchObject({ ...choice, priority: 1, limit: 50, offset: index * 50 })
    expect(input).not.toHaveProperty('group')
  }
  view.display.scope = 'closed'
  expect(taskQuery('space', groupList(view, { by: 'stage', id: 'done' })).group).toBe('closed')
})

it('uses a rolling three-day cutoff and local midnight across a clock change', () => {
  const now = Date.parse('2026-03-29T12:15:00Z')
  expect(closedSince('3', null, now)).toBe('2026-03-26T12:15:00.000Z')
  expect(closedSince('today', 'Europe/Warsaw', now)).toBe('2026-03-28T23:00:00.000Z')
  expect(closedSince('always', null, now)).toBeUndefined()
})

it.each(['calendar', 'timeline'] as const)('leaves %s outside daily visibility rules', (layout) => {
  expect(visibilityQuery(undefined, { closedWindow: 'never' }, false, layout)).toEqual({ closedWindow: 'always', showCancelled: true })
})

it('keeps preferences personal and restores them on leaving history', () => {
  const space = { closedWindow: '7' } as Space
  const personal = { closedWindow: '30', showCancelled: true } as const
  expect(visibilityQuery(undefined, {}, false, 'board').closedWindow).toBe('3')
  expect(visibilityQuery(space, {}, false, 'list').closedWindow).toBe('7')
  expect(visibilityQuery(space, personal, true, 'board')).toMatchObject({ group: 'closed', showCancelled: true })
  space.closedWindow = 'never'
  expect(visibilityQuery(space, personal, false, 'board')).toEqual(personal)
  expect(visibilityQuery(space, {}, false, 'spreadsheet').closedWindow).toBe('never')
})

describe('paged tasks', () => {
  it.each([PAGE, SPAN])('reads all matching IDs in order, %i at a time', (size) => {
    const query = { priority: 1, stage: 'todo', orderBy: 'due', direction: 'desc' }
    const ids = Array.from({ length: 243 }, (_, index) => String(index))
    const pages = Array.from({ length: Math.ceil(ids.length / size) }, (_, index) => {
      const request = pageRequest(query, size, index)
      expect(request).toMatchObject(query)
      expect(request.limit).toBeLessThanOrEqual(200)
      const tasks = ids.slice(request.offset, request.offset + request.limit).map((id) => ({ task: { id } }))
      return { tasks, total: ids.length } as TaskList
    })
    expect(mergePages(pages[0]!, pages.slice(1)).tasks.map((x) => x.task.id)).toEqual(ids)
    expect(mergePages(pages[0]!, pages).tasks.map((x) => x.task.id)).toEqual(ids)
    expect(pageRequest(query, size, pages.length).offset).toBeGreaterThanOrEqual(ids.length)
  })
})
