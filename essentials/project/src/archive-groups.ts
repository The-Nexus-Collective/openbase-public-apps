import { NONE, type BoardColumn, type GroupBy, type KeyedTask, type Task } from '../shared/project'

function groupIds(task: Task, by: GroupBy): string[] {
  if (by === 'assignee') return task.assignees ?? []
  if (by === 'label') return task.labels ?? []
  if (by === 'module') return task.modules ?? []
  if (by === 'none') return []
  const value = task[by]
  return value == null ? [] : [String(value)]
}

export function archiveGroups(tasks: KeyedTask[], columns: BoardColumn[], by: GroupBy) {
  // The board provides names and ordering. Its per-column previews are incomplete.
  const groups = columns.map((column) => ({ ...column, tasks: [] as KeyedTask[] }))
  const buckets = new Map(groups.map((group) => [group.id, group.tasks]))
  const remaining: KeyedTask[] = []
  for (const item of tasks) {
    const ids = groupIds(item.task, by)
    const matches = [...new Set(ids.length ? ids : [NONE])].filter((id) => buckets.has(id))
    if (!matches.length) remaining.push(item)
    for (const id of matches) buckets.get(id)!.push(item)
  }
  return { groups, remaining }
}
