import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import type { DefaultReactSuggestionItem } from '@blocknote/react'
import type { PageEditor } from './schema'
import { editorWordsFor, type EditorWords } from './words-editor'

export const NEW_VIEWS = ['table', 'board', 'gallery', 'list', 'feed', 'calendar', 'timeline'] as const
export const NEW_CHARTS = ['column', 'bar', 'line', 'donut'] as const
export type NewView = { type: (typeof NEW_VIEWS)[number] | 'chart' | 'form'; chart?: (typeof NEW_CHARTS)[number] }

type Hooks = { createDatabase: (block: string, view?: NewView) => void; fullDatabase?: (block: string) => void; editorWords?: EditorWords }

const SUGGESTED_MOST = 5
const recent: string[] = []

const VIEW_ICONS: Record<(typeof NEW_VIEWS)[number], string> = { table: '▦', board: '▥', gallery: '▣', list: '☰', feed: '▤', calendar: '📅', timeline: '⇶' }
const CHART_ICONS: Record<(typeof NEW_CHARTS)[number], string> = { column: '📊', bar: '☰', line: '📈', donut: '◔' }

export function databaseItems(editor: PageEditor, hooks: Hooks): DefaultReactSuggestionItem[] {
  const w = hooks.editorWords ?? editorWordsFor('en')
  const group = w.databaseGroup
  const inline = (view: NewView) => () => {
    const placed = insertOrUpdateBlockForSlashMenu(editor, { type: 'database' })
    hooks.createDatabase(placed.id, view)
  }
  return [
    ...NEW_VIEWS.map((type) => ({
      title: w[`newView_${type}`],
      subtext: w.newViewHint,
      aliases: [type, `${type} view`, 'view', 'database'],
      group,
      icon: <span aria-hidden>{VIEW_ICONS[type]}</span>,
      onItemClick: inline({ type }),
    })),
    ...NEW_CHARTS.map((chart) => ({
      title: w[`newChart_${chart}`],
      subtext: w.newChartHint,
      aliases: ['chart', 'graph', chart],
      group,
      icon: <span aria-hidden>{CHART_ICONS[chart]}</span>,
      onItemClick: inline({ type: 'chart', chart }),
    })),
    {
      title: w.newForm,
      subtext: w.newFormHint,
      aliases: ['form', 'survey', 'questions'],
      group,
      icon: <span aria-hidden>☑</span>,
      onItemClick: inline({ type: 'form' }),
    },
    ...(hooks.fullDatabase
      ? [
          {
            title: w.fullPageDatabase,
            subtext: w.fullPageDatabaseHint,
            aliases: ['database', 'full page', 'db', 'page'],
            group,
            icon: <span aria-hidden>▤</span>,
            onItemClick: () => {
              const placed = insertOrUpdateBlockForSlashMenu(editor, { type: 'subpage' })
              hooks.fullDatabase?.(placed.id)
            },
          },
        ]
      : []),
  ]
}

const DEFAULT_SUGGESTED = ['heading', 'check_list', 'bullet_list', 'table']

const idOf = (item: DefaultReactSuggestionItem) => (item as { key?: string }).key ?? item.title

export function rememberSlash(id: string): void {
  const at = recent.indexOf(id)
  if (at >= 0) recent.splice(at, 1)
  recent.unshift(id)
  recent.length = Math.min(recent.length, SUGGESTED_MOST)
}

export function forgetSlash(): void {
  recent.length = 0
}

export function withSuggested(items: DefaultReactSuggestionItem[], query: string, words: EditorWords): DefaultReactSuggestionItem[] {
  const tracked = items.map((item) => ({
    ...item,
    onItemClick: () => {
      rememberSlash(idOf(item))
      item.onItemClick()
    },
  }))
  if (query) return filterSuggestionItems(tracked, query)
  const byId = new Map(tracked.map((item) => [idOf(item), item]))
  const ids = [...recent, ...DEFAULT_SUGGESTED].filter((id, i, all) => byId.has(id) && all.indexOf(id) === i).slice(0, SUGGESTED_MOST)
  const suggested = ids.map((id) => ({ ...byId.get(id)!, title: `${byId.get(id)!.title}\u200b`, group: words.suggested }))
  return [...suggested, ...tracked]
}
