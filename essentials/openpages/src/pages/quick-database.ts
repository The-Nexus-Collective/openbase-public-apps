import { useAction } from '@openbase/app-sdk/react'
import { notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Setup } from '../../server/setup'
import type { NewView } from '../canvas/editor'
import type { Strings } from '../i18n'
import { errorText } from '../shared'
import { suggestedSetup } from './new-database'

type Made = { block: string; page: string; title: string }
type Plan = { setup?: Setup; tags?: string; then?: { type: 'chart' | 'form' | 'feed'; name: string; chart?: { kind: string } } }

const NAMES = { table: 'viewTable', board: 'viewBoard', gallery: 'viewGallery', list: 'viewList', feed: 'viewFeed', calendar: 'viewCalendar', timeline: 'viewTimeline', chart: 'viewChart', form: 'viewForm' } as const

export function planFor(t: Strings, view: NewView): Plan {
  const name = t[NAMES[view.type]]
  const status = suggestedSetup(t, 'tasks').setup.properties[0]!
  const tags = { name: t.tagsProperty, type: 'multi' as const }
  const date = { name: t.setupDate, type: 'date' as const }
  if (view.type === 'board') return { setup: { properties: [status], views: [{ name, type: 'board', by: status.name }] } }
  if (view.type === 'calendar' || view.type === 'timeline') return { setup: { properties: [date], views: [{ name, type: view.type, by: date.name }] } }
  if (view.type === 'table' || view.type === 'list' || view.type === 'gallery') return { setup: { properties: [tags], views: [{ name, type: view.type }] } }
  if (view.type === 'chart') return { setup: { properties: [status], views: [{ name: t.viewTable, type: 'table' }] }, then: { type: 'chart', name, chart: { kind: view.chart ?? 'column' } } }
  return { tags: t.tagsProperty, then: { type: view.type, name } }
}

export function useQuickDatabase(t: Strings, parent: string, done: (made: Made) => Promise<void> | void, failed: (block: string) => void) {
  const create = useAction<{ id: string; view: string }>(app, 'createDatabase')
  const change = useAction(app, 'updateView')
  return async (block: string, view: NewView | null) => {
    const title = t.untitledDatabase
    try {
      const plan = view ? planFor(t, view) : { tags: t.tagsProperty }
      const made = await create.run({ parent, title, ...(plan.setup ? { setup: plan.setup } : { tags: plan.tags }) })
      if (plan.then) await change.run({ view: made.view, ...plan.then })
      await done({ block, page: made.id, title })
    } catch (err) {
      failed(block)
      void notify(errorText(err, t))
    }
  }
}
