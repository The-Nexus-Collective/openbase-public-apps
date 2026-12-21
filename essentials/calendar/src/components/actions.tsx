import { useMemo, useState, useSyncExternalStore } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, List, ListItem, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { EventInput, Occurrence, PartStat, Scope } from '../../shared/calendar'
import { errorText, optimistic, refreshAll, timeZone } from '../cal'
import type { T } from '../i18n'

/* ---------- Asking which occurrences a change is for ---------- */

type Ask = { kind: 'edit' | 'delete'; allowFollowing: boolean; resolve: (s: Scope | null) => void }
let current: Ask | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function askScope(kind: Ask['kind'], allowFollowing = true): Promise<Scope | null> {
  current?.resolve(null)
  return new Promise((resolve) => {
    current = { kind, allowFollowing, resolve }
    emit()
  })
}

export function ScopeDialog({ i18n }: { i18n: T }) {
  const { t } = i18n
  const ask = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
  const [choice, setChoice] = useState<Scope>('one')
  const close = (s: Scope | null) => {
    const a = current
    current = null
    setChoice('one')
    emit()
    a?.resolve(s)
  }
  const options = [{ value: 'one', label: t('scopeOne') }, ...(ask?.allowFollowing !== false ? [{ value: 'following', label: t('scopeFollowing') }] : []), { value: 'all', label: t('scopeAll') }]
  return (
    <Dialog
      open={ask !== null}
      title={ask?.kind === 'delete' ? t('scopeDeleteTitle') : t('scopeTitle')}
      size="sm"
      onClose={() => close(null)}
      actions={
        <>
          <Button variant="ghost" onPress={() => close(null)}>
            {t('cancel')}
          </Button>
          <Button variant={ask?.kind === 'delete' ? 'danger' : 'primary'} onPress={() => close(choice)}>
            {t('ok')}
          </Button>
        </>
      }
    >
      <List>
        {options.map((o) => (
          <ListItem key={o.value} title={o.label} icon={choice === o.value ? 'check' : 'circle'} selected={choice === o.value} onPress={() => setChoice(o.value as Scope)} />
        ))}
      </List>
    </Dialog>
  )
}

/* ---------- Changing events ---------- */

export type SaveRequest = {
  calendar: string
  uid?: string
  event: EventInput
  scope?: Scope
  occurrence?: Occurrence | null
  moveTo?: string
}

function isConflict(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && ((err as { status?: number }).status === 409 || (err as { code?: string }).code === 'conflict'))
}

export function useEventActions(i18n: T) {
  const { t } = i18n
  const saveA = useAction<{ calendar: string; uid: string; etag: string }>(app, 'save')
  const removeA = useAction<{ removed: boolean }>(app, 'remove')
  const respondA = useAction(app, 'respond')
  const sourceA = useAction<{ ics: string; etag: string }>(app, 'source')
  const restoreA = useAction(app, 'restore')

  return useMemo(() => {
    const fail = (err: unknown) => void notify({ message: isConflict(err) ? t('conflict') : `${t('error')}: ${errorText(err)}`, tone: 'danger' })

    async function withUndo(calendar: string, uid: string, message: string, run: (sourceEtag?: string) => Promise<unknown>) {
      const before = await sourceA.run({ calendar, uid }).catch(() => null)
      await run(before?.etag)
      void refreshAll()
      if (!before) {
        void notify({ message })
        return
      }
      const answer = await notify({ message, action: t('undo') })
      if (answer === 'action') {
        try {
          await restoreA.run({ calendar, uid, ics: before.ics })
        } catch (err) {
          fail(err)
        }
        void refreshAll()
      }
    }

    async function save(req: SaveRequest): Promise<boolean> {
      const occ = req.occurrence ?? null
      const input = {
        calendar: req.calendar,
        ...(req.uid ? { uid: req.uid } : {}),
        event: req.event,
        timeZone,
        ...(occ?.recurring && occ.recurrenceId ? { recurrenceId: occ.recurrenceId, scope: req.scope ?? 'all' } : {}),
        ...(occ ? { occurrence: { start: occ.start, end: occ.end, allDay: occ.allDay } } : {}),
        ...(req.moveTo && req.moveTo !== req.calendar ? { moveTo: req.moveTo } : {}),
      }
      try {
        const guests = req.event.guests?.length ?? 0
        const message = !req.uid ? (guests ? `${t('created')} · ${t('invitesSent')}` : t('created')) : guests ? `${t('saved')} · ${t('sendUpdate')}` : t('saved')
        if (req.uid) await withUndo(req.calendar, req.uid, message, () => saveA.run(input))
        else {
          await saveA.run(input)
          void refreshAll()
          void notify({ message })
        }
        return true
      } catch (err) {
        fail(err)
        void refreshAll()
        return false
      }
    }

    async function move(e: Occurrence, change: { start: string; end: string; allDay: boolean }) {
      let scope: Scope = 'all'
      if (e.recurring && e.recurrenceId) {
        const s = await askScope('edit')
        if (!s) return
        scope = s
      }
      optimistic.change(e.key, change)
      try {
        // A provider can version an occurrence independently of the series we are editing.
        await withUndo(e.calendar, e.uid, e.guests.length ? `${t('moved')} · ${t('sendUpdate')}` : t('moved'), (sourceEtag) =>
          saveA.run({ calendar: e.calendar, uid: e.uid, etag: e.recurring ? sourceEtag ?? e.etag : e.etag, event: change, timeZone, ...(e.recurring && e.recurrenceId ? { recurrenceId: e.recurrenceId, scope } : {}), occurrence: { start: e.start, end: e.end, allDay: e.allDay } }),
        )
      } catch (err) {
        optimistic.forget(e.key)
        fail(err)
      }
    }

    async function remove(e: Occurrence): Promise<boolean> {
      let scope: Scope = 'all'
      if (e.recurring && e.recurrenceId && e.editable) {
        const s = await askScope('delete')
        if (!s) return false
        scope = s
      }
      optimistic.hide(e.key)
      try {
        const run = () => removeA.run({ calendar: e.calendar, uid: e.uid, scope, ...(e.recurrenceId ? { recurrenceId: e.recurrenceId } : {}) })
        if (e.editable) await withUndo(e.calendar, e.uid, t('deleted'), run)
        else {
          await run()
          void refreshAll()
          void notify({ message: t('deleted') })
        }
        return true
      } catch (err) {
        optimistic.forget(e.key)
        fail(err)
        return false
      }
    }

    async function respond(e: Occurrence, answer: Exclude<PartStat, 'NEEDS-ACTION'>) {
      try {
        await respondA.run({ calendar: e.calendar, uid: e.uid, answer })
        void refreshAll()
        void notify({ message: t('rsvpSaved') })
      } catch (err) {
        fail(err)
      }
    }

    return { save, move, remove, respond, saving: saveA.loading }
  }, [saveA, removeA, respondA, sourceA, restoreA, t])
}
