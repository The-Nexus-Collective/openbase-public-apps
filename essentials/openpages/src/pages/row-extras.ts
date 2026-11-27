import type { MenuEntry, TableColumn } from '@openbase/app-sdk/ui'
import type { PropertyType, ViewDisplay } from '../../openbase.app'
import { fill, type Strings } from '../i18n'
import { GROUPABLE } from './view-display'

const CARD_SUBS_SHOWN = 3

type Thread = { thread: string | null; property: string | null; resolved?: boolean | null }
type SubRow = { title: string; icon: string | null }

export function propertyThreads(comments: Thread[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const c of comments) if (!c.thread && c.property && !c.resolved) out[c.property] = (out[c.property] ?? 0) + 1
  return out
}

export const columnWraps = (d: ViewDisplay, key: string): boolean => d.wrapColumns?.[key] ?? d.wrap === true

export const wrapToggle = (d: ViewDisplay, key: string): { display: Pick<ViewDisplay, 'wrapColumns'> } => ({ display: { wrapColumns: { ...(d.wrapColumns ?? {}), [key]: !columnWraps(d, key) } } })

export function headerEntries(t: Strings, view: { groupBy: string | null }, key: string, type: PropertyType | 'title', calculation: TableColumn['calculation']): MenuEntry[] {
  const calc: MenuEntry[] = calculation?.menu ? [{ id: 'calc', label: t.calculate, icon: 'hash', items: calculation.menu.map((m) => ('id' in m ? { ...m, id: `calc:${m.id}` } : m)) }] : []
  const group: MenuEntry[] = type !== 'title' && GROUPABLE.includes(type) ? [{ id: 'group-by', label: t.groupByProperty, icon: 'layers', checked: view.groupBy === key }] : []
  return [...group, ...calc]
}

export function headerChoice(id: string, key: string, view: { groupBy: string | null; subGroupBy: string | null }): Record<string, unknown> | null {
  if (id.startsWith('calc:')) return { display: { calculations: { [key]: id === 'calc:none' ? null : id.slice(5) } } }
  if (id === 'group-by') return view.groupBy === key ? { clearGroup: true } : { groupBy: key, ...(view.subGroupBy === key ? { clearSubGroup: true } : {}) }
  return null
}

export function subItemLines(t: Strings, subs: SubRow[], untitled: string): string[] {
  const named = subs.slice(0, CARD_SUBS_SHOWN).map((r) => `↳ ${r.icon ? `${r.icon} ` : ''}${r.title || untitled}`)
  return subs.length > CARD_SUBS_SHOWN ? [...named, fill(t.subItemMore, { n: subs.length - CARD_SUBS_SHOWN })] : named
}

export const descriptionDraft = (t: Strings, name: string) => ({ name: name.trim() ? name : t.skillDescriptionName, type: 'text' as const, ai: { on: true, instruction: t.skillDescriptionInstruction, auto: true } })
