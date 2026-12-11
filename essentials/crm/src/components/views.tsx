import { useEffect, useRef, useState } from 'react'
import { useAction, useClient, useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Menu, TextField, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ViewEntity } from '../../shared/constants'
import { attempt, csvOf, todayIso, useCrm } from '../lib'

export type Sort = { key: string; direction: 'asc' | 'desc' }

/** What a saved view keeps of a list: search, filters, sort, columns and layout. */
export type ViewState = {
  query: string
  state: string
  owner: string
  country: string
  industry: string
  pipeline: string
  stage: string
  custom: Record<string, string>
  sort: Sort
  hidden: string[]
  order: string[]
  layout: 'table' | 'board'
}

export function startView(patch: Partial<ViewState> = {}): ViewState {
  return { query: '', state: '', owner: '', country: '', industry: '', pipeline: '', stage: '', custom: {}, sort: { key: 'name', direction: 'asc' }, hidden: [], order: [], layout: 'table', ...patch }
}

function parseView(raw: unknown, start: ViewState): ViewState {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Partial<ViewState>) : {}
  const text = (x: unknown, d: string) => (typeof x === 'string' ? x : d)
  const list = (x: unknown, d: string[]) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : d)
  const sort = v.sort && typeof v.sort.key === 'string' ? { key: v.sort.key, direction: v.sort.direction === 'desc' ? ('desc' as const) : ('asc' as const) } : start.sort
  const custom = v.custom && typeof v.custom === 'object' ? Object.fromEntries(Object.entries(v.custom).filter((e): e is [string, string] => typeof e[1] === 'string')) : {}
  return {
    query: text(v.query, start.query),
    state: text(v.state, start.state),
    owner: text(v.owner, start.owner),
    country: text(v.country, start.country),
    industry: text(v.industry, start.industry),
    pipeline: text(v.pipeline, start.pipeline),
    stage: text(v.stage, start.stage),
    custom,
    sort,
    hidden: list(v.hidden, start.hidden),
    order: list(v.order, start.order),
    layout: v.layout === 'board' ? 'board' : v.layout === 'table' ? 'table' : start.layout,
  }
}

/**
 * The list's current view and the saved views of one entity: the default view opens once,
 * and the menu switches, saves, updates, shares, makes default and deletes views.
 */
export function useSavedViews(entity: ViewEntity, start: ViewState) {
  const { t, me, admin } = useCrm()
  const saved = useCollection(app, 'views', { where: { entity }, orderBy: { field: 'name' }, limit: 200 })
  const save = useAction<{ id: string }>(app, 'saveView')
  const remove = useAction(app, 'deleteView')
  const [view, setView] = useState<ViewState>(start)
  const [viewId, setViewId] = useState<string | null>(null)
  const [naming, setNaming] = useState(false)
  const opened = useRef(false)

  useEffect(() => {
    if (opened.current || saved.loading) return
    opened.current = true
    const fallback = saved.items.find((v) => v.isDefault)
    if (fallback) {
      setViewId(fallback.id)
      setView(parseView(fallback.state, start))
    }
  }, [saved.loading, saved.items])

  const shown = saved.items.filter((v) => v.shared || v.owner === me)
  const chosen = saved.items.find((v) => v.id === viewId) ?? null
  const mayChange = Boolean(chosen && (chosen.owner === me || admin))
  const change = (patch: Partial<ViewState>) => setView((v) => ({ ...v, ...patch }))

  async function onSelect(id: string) {
    if (id.startsWith('view:')) {
      const v = saved.items.find((x) => x.id === id.slice(5))
      if (v) {
        setViewId(v.id)
        setView(parseView(v.state, start))
      }
      return
    }
    if (id === 'all') {
      setViewId(null)
      setView(start)
      return
    }
    if (id === 'saveAs') return setNaming(true)
    if (!chosen) return
    const base = { id: chosen.id, name: chosen.name, entity, shared: Boolean(chosen.shared), isDefault: Boolean(chosen.isDefault) }
    if (id === 'update') await attempt(t, () => save.run({ ...base, state: view }), t('viewUpdated'))
    if (id === 'share') await attempt(t, () => save.run({ ...base, shared: !chosen.shared }))
    if (id === 'default') await attempt(t, () => save.run({ ...base, isDefault: !chosen.isDefault }))
    if (id === 'delete' && (await attempt(t, () => remove.run({ view: chosen.id })))) setViewId(null)
  }

  const menu = (
    <Menu
      label={chosen?.name ?? t('allRecordsView')}
      icon="layers"
      items={[
        { id: 'all', label: t('allRecordsView'), checked: !chosen },
        ...shown.map((v) => ({ id: `view:${v.id}`, label: v.isDefault ? t('viewDefaultName', { name: v.name }) : v.name, checked: v.id === chosen?.id })),
        { type: 'separator' as const },
        { id: 'saveAs', label: t('saveViewAs'), icon: 'add' },
        ...(chosen && mayChange ? [{ id: 'update', label: t('updateView'), icon: 'save' }] : []),
        ...(chosen && admin ? [{ id: 'share', label: t('shareView'), icon: 'users', checked: Boolean(chosen.shared) }] : []),
        ...(chosen && admin ? [{ id: 'default', label: t('makeDefaultView'), icon: 'star', checked: Boolean(chosen.isDefault) }] : []),
        ...(chosen && mayChange ? [{ id: 'delete', label: t('deleteView'), icon: 'trash', tone: 'danger' as const }] : []),
      ]}
      onSelect={(id) => void onSelect(id)}
    />
  )

  const dialog = (
    <ViewNameDialog
      open={naming}
      onClose={() => setNaming(false)}
      onSave={async (name) => {
        const created = await save.run({ name, entity, state: view })
        setViewId(created.id)
        setNaming(false)
      }}
    />
  )

  return { view, change, reset: () => setView({ ...start, sort: view.sort, hidden: view.hidden, order: view.order, layout: view.layout, pipeline: view.pipeline }), menu, dialog }
}

function ViewNameDialog({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const { t } = useCrm()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setName('')
  }, [open])
  async function submit() {
    if (!name.trim()) return
    setBusy(true)
    await attempt(t, () => onSave(name.trim()))
    setBusy(false)
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('saveViewAs')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!name.trim()} loading={busy}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('viewName')} value={name} placeholder={t('viewNameExample')} onChange={setName} required autoFocus />
      </Form>
    </Dialog>
  )
}

/** Writes rows as a CSV file into the person's drive, where they choose. */
export function useCsvExport() {
  const { t } = useCrm()
  const client = useClient(app)
  return async (title: string, header: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]) => {
    const target = await saveFileDialog({ name: `${title} ${todayIso()}.csv` })
    if (!target) return
    const ok = await attempt(t, () => client.files.save(new Blob([csvOf(header, rows)], { type: 'text/csv;charset=utf-8' }), target))
    if (ok) void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
  }
}

/** Orders columns as the view keeps them and hides the hidden ones; the first column always shows. */
export function placeColumns<C extends { key: string }>(columns: readonly C[], view: ViewState): Array<C & { hidden: boolean }> {
  const first = columns[0]?.key
  const placed = view.order.length ? [...columns].sort((a, b) => (view.order.indexOf(a.key) + 1 || 999) - (view.order.indexOf(b.key) + 1 || 999)) : [...columns]
  return placed.map((c) => ({ ...c, hidden: c.key !== first && view.hidden.includes(c.key) }))
}

/** Every row of a paged read action, 200 at a time, for an export. */
export async function allPages<R>(load: (offset: number) => Promise<{ rows: R[]; total: number }>): Promise<R[]> {
  const out: R[] = []
  for (let offset = 0; offset < 20_000; offset += 200) {
    const page = await load(offset)
    out.push(...page.rows)
    if (page.rows.length < 200 || out.length >= page.total) break
  }
  return out
}
