import type { BalanceRow } from '@openbase/app-sdk'
import { CATEGORIES, OPEN, PRIORITIES, type Category } from '../shared/project'

export function assignmentQuery(assignee: string) {
  return { sum: ['priority'], groupBy: ['state', 'priority'], where: { assignees: assignee, archived: null, intake: null } }
}

export function assignmentTotals(rows: Pick<BalanceRow, 'count' | 'group'>[]) {
  const states: Record<Category, number> = { backlog: 0, todo: 0, started: 0, done: 0, cancelled: 0 }
  const priorities = PRIORITIES.map(() => 0)
  for (const { group, count } of rows) {
    const state = CATEGORIES.find((c) => c === group.state)
    if (!state) continue
    states[state] += count
    const p = group.priority
    if (OPEN.includes(state) && typeof p === 'number' && priorities[p] !== undefined) priorities[p] += count
  }
  return { states, priorities, assigned: CATEGORIES.reduce((sum, state) => sum + states[state], 0) }
}
