import { describe, expect, it } from 'vitest'
import type { TaskList } from '../shared/project'
import { calendarQuery, mergePages, pageRequest, PAGE, SPAN } from '../src/task-pages'
import { groupEstimate, groupList, taskQuery, viewState } from '../src/project'

describe('show all in list', () => {
  it.each(['small', '-'])('preserves the estimate %s and the existing list scope when drilling down', (estimate) => {
    const view = viewState(null)
    view.filters.label = 'release'
    const column = { by: 'stage', id: 'todo' } as const
    const lane = { by: 'estimate', id: estimate } as const
    const list = groupList(view, column, lane)
    expect(taskQuery('space', list, groupEstimate(column, lane))).toEqual({ space: 'space', group: 'all', stage: 'todo', estimate, label: 'release' })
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
