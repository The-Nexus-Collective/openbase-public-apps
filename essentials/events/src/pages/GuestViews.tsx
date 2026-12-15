import { useRef, useState } from 'react'
import { useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, Dialog, Menu, TextField, notify, type TableColumn } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { GuestViews, Layout } from '../../shared/guest-list'
import { useStrings } from '../i18n'

const initial: GuestViews = { active: '', views: [] }

export function placeColumns(available: TableColumn[], layout?: Layout) {
  const byKey = new Map(available.map(c => [c.key, c]))
  const order = [...new Set([...(layout?.order ?? []), ...byKey.keys()])]
  const columns = order.flatMap(key => {
    const column = byKey.get(key)
    if (!column) return []
    const hidden = layout?.order.includes(key) ? layout.hidden.includes(key) : column.hidden
    return [{ ...column, hidden, size: layout?.sizes[key] }]
  })
  if (!columns.some(c => !c.hidden) && columns[0]) columns[0].hidden = false
  return columns
}

export function useGuestViews(event: string) {
  const t = useStrings()
  const labels = t.guestViews
  const { user } = useMe(app)
  const saved = useCollection(app, 'guestViews', { where: { event }, limit: 1 })
  const record = saved.items[0]
  const [pending, setPending] = useState<GuestViews>()
  const [dialog, setDialog] = useState<'save' | 'delete' | null>(null)
  const [name, setName] = useState('')
  const queue = useRef(Promise.resolve())
  const inserted = useRef<string | undefined>(undefined)
  const current = pending ?? record?.preferences ?? initial
  const { active, views } = current
  const layout = views.find(v => v.name === active)?.layout
  const ready = !!user && !saved.loading && !saved.error

  function save(preferences: GuestViews) {
    if (!user || !ready || JSON.stringify(current) === JSON.stringify(preferences)) return
    setPending(preferences)
    // Rapid checkboxes may arrive while the first insert is still in flight.
    queue.current = queue.current.then(async () => {
      const id = record?.id ?? inserted.current
      if (id) await saved.update(id, { preferences })
      else inserted.current = (await saved.insert({ event, person: user.id, preferences })).id
    }).catch(() => { void notify(labels.failed) }).finally(() => {
      setPending(latest => latest === preferences ? undefined : latest)
    })
  }

  function update(layout: Layout) {
    const next = views.map(v => v.name === active ? { name: active, layout } : v)
    if (!views.some(v => v.name === active)) next.push({ name: active, layout })
    save({ active, views: next })
  }

  function controls(shown: Layout) {
    const trimmed = name.trim()
    const duplicate = [labels.default, ...views.map(v => v.name)].some(v => trimmed && v.toLowerCase() === trimmed.toLowerCase())
    return (
      <>
        <Menu label={active || labels.default} icon="layers" items={[
          { id: 'default', label: labels.default, checked: !active },
          ...views.filter(v => v.name).map(v => ({ id: 'view:' + v.name, label: v.name, checked: active === v.name })),
          { type: 'separator' },
          { id: 'save', label: labels.save, icon: 'add' },
          { id: 'reset', label: labels.reset },
          ...(active ? [{ id: 'delete', label: labels.remove, tone: 'danger' as const }] : []),
        ]} onSelect={key => {
          if (key === 'save') { setName(''); setDialog('save') }
          else if (key === 'delete') setDialog('delete')
          else if (key === 'reset') {
            if (active) update({ order: [], hidden: [], sizes: {} })
            else save({ active, views: views.filter(v => v.name) })
          } else save({ views, active: key === 'default' ? '' : key.slice(5) })
        }} />
        <Dialog open={dialog !== null} title={dialog === 'delete' ? labels.remove : labels.save} onClose={() => setDialog(null)}
          actions={<>
            <Button variant="secondary" onPress={() => setDialog(null)}>{t.common.cancel}</Button>
            {dialog === 'delete'
              ? <Button variant="danger" onPress={() => { save({ active: '', views: views.filter(v => v.name !== active) }); setDialog(null) }}>{labels.remove}</Button>
              : <Button disabled={!trimmed || duplicate || trimmed.length > 60} onPress={() => {
                  save({ active: trimmed, views: [...views, { name: trimmed, layout: shown }] })
                  setDialog(null)
                }}>{labels.save}</Button>}
          </>}>
          {dialog === 'delete' ? active : <TextField label={labels.name} value={name} onChange={setName} autoFocus error={duplicate ? labels.duplicate : undefined} description={labels.hint} />}
        </Dialog>
      </>
    )
  }
  return { ready, controls, layout, update, error: saved.error }
}
