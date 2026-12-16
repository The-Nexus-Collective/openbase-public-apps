import { describe, expect, it } from 'vitest'
import type { BoardColumn, KeyedTask, Task } from '../shared/project'
import { archiveGroups } from '../src/archive-groups'
import { assignmentTotals } from '../src/assignment-totals'
import { mergePages, pageRequest, PAGE, SPAN } from '../src/task-pages'
import { sourceBatches, visibleLinks } from '../src/timeline-links'

const rows = (count: number): KeyedTask[] => Array.from({ length: count }, (_, i) => ({
  key: `QA-${i + 1}`, task: { id: String(i + 1), stage: 'todo', priority: 1 } as Task,
}))

describe('assignment summary', () => {
  it('counts all 201 open assignments independently of ordering and excludes closed work from priorities', () => {
    const groups = [
      { group: { state: 'todo', priority: 1 }, count: 200 },
      { group: { state: 'started', priority: 4 }, count: 1 },
      { group: { state: 'cancelled', priority: 4 }, count: 1 },
    ]
    const totals = assignmentTotals(groups)
    expect(totals.priorities).toEqual([0, 200, 0, 0, 1])
    expect(totals.assigned).toBe(202)
    expect(assignmentTotals(groups.reverse())).toEqual(totals)
    expect(assignmentTotals([]).priorities).toEqual([0, 0, 0, 0, 0])
  })
})

it.each([200, 201, 467])('pages %i ordered assignments with a fixed limit and unchanged filters', (total) => {
  const tasks = rows(total)
  const query = { person: 'p', mine: 'assigned', priority: 1, orderBy: 'updatedAt' }
  const pages = Array.from({ length: Math.ceil(total / PAGE) }, (_, index) => {
    const request = pageRequest(query, PAGE, index)
    expect(request).toMatchObject({ ...query, limit: 50, offset: index * 50 })
    return { total, tasks: tasks.slice(request.offset, request.offset + request.limit) }
  })
  expect(mergePages(pages[0]!, pages.slice(1)).tasks).toEqual(tasks)
})

it.each([100, 101, 200, 201, 421])('groups all %i archived rows independently of the group preview', (total) => {
  const tasks = rows(total)
  const column: BoardColumn = { id: 'todo', name: 'To do', tasks: tasks.slice(0, 100), total }
  const pages = Array.from({ length: Math.ceil(total / SPAN) }, (_, i) => ({ total, tasks: tasks.slice(i * SPAN, (i + 1) * SPAN) }))
  const flat = mergePages(pages[0]!, pages.slice(1))
  const { groups, remaining } = archiveGroups(flat.tasks, [column], 'stage')
  expect(flat.total).toBe(total)
  expect(groups[0]?.tasks.map((t) => t.key)).toEqual(tasks.map((t) => t.key))
  expect(remaining).toEqual([])
})

it('preserves multiple memberships without duplicating a row in one group or dropping a missing group', () => {
  const tasks = rows(3)
  tasks[0]!.task.labels = ['a', 'b', 'a']
  tasks[1]!.task.labels = ['unknown']
  const columns = ['a', 'b', '-'].map((id) => ({ id, name: id, total: 1, tasks: [] }))
  const { groups, remaining } = archiveGroups(tasks, columns, 'label')
  expect(groups.map((g) => g.tasks.map((t) => t.key))).toEqual([['QA-1'], ['QA-1'], ['QA-3']])
  expect(remaining.map((t) => t.key)).toEqual(['QA-2'])
})

it('loads link sources past 200, keeps both directions across pages and hides filtered endpoints', () => {
  const ids = rows(401).map(({ task }) => task.id)
  const chunks = sourceBatches(ids)
  expect(chunks.flat()).toEqual(ids)
  expect(chunks.every((batch) => batch.length <= 50)).toBe(true)
  const links = new Map([
    ['first', [{ task: '1', other: '201' }, { task: '1', other: '200' }]],
    ['last', [{ task: '401', other: '1' }]],
  ])
  expect(visibleLinks(ids, links)).toEqual([{ from: '1', to: '201' }, { from: '1', to: '200' }, { from: '401', to: '1' }])
  expect(visibleLinks(ids.slice(0, 200), links)).toEqual([{ from: '1', to: '200' }])
  expect(visibleLinks([], links)).toEqual([])
})
