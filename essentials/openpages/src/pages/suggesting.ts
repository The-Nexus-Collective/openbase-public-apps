import { useEffect, useMemo, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { notify, useShellContext, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { PendingSuggestion } from '../../server/suggestions'
import type { Inline } from '../../shared/blocks/types'
import type { SuggestMessage, SuggestProps } from '../canvas/suggest-view'
import { moreWordsFor } from '../canvas/words-more'

const MENU_ID = 'suggest'

export type SuggestingPage = { id: string; kind: string | null; status: string; locked: boolean }

export function useSuggesting(route: string, page: SuggestingPage | null, access: { write: boolean; comment: boolean } | null, me: string | null) {
  const { locale } = useShellContext()
  const words = moreWordsFor(locale)
  const id = page?.id ?? ''
  const pending = useReadAction<{ suggestions: PendingSuggestion[] }>(app, 'pendingSuggestions', route ? { page: route } : null, { collections: ['suggestions'] })
  const send = useAction<{ kept: string[]; stale: string[] }>(app, 'suggestEdits')
  const settle = useAction<{ settled: number }>(app, 'settleSuggestions')
  const sendChange = useAction<{ id: string }>(app, 'suggestBlockChange')
  const [state, setState] = useState<{ page: string; on: boolean; at: number }>({ page: id, on: false, at: 0 })
  useEffect(() => setState({ page: id, on: false, at: 0 }), [id])
  const on = state.page === id && state.on
  const allowed = page !== null && page.status === 'active' && !page.locked && page.kind !== 'database' && page.kind !== 'space' && (access?.write === true || access?.comment === true)
  const list = pending.data?.suggestions
  const props = useMemo<SuggestProps>(
    () => ({
      ...(me ? { me } : {}),
      mayComment: access?.comment === true,
      suggest: state.at ? { on: state.on, at: state.at } : null,
      pending: (list ?? []).map((p) => ({ id: p.id, block: p.block, by: p.by, base: p.base, content: p.content, mine: p.mine, ...(p.after ? { after: p.after } : {}), ...(p.change ? { change: p.change } : {}) })),
    }),
    [me, access?.comment, state.on, state.at, list],
  )
  const menu: MenuEntry[] = allowed ? [{ id: MENU_ID, label: on ? words.stopSuggesting : words.suggestEdits, icon: 'edit', checked: on }] : []
  const select = (choice: string): boolean => {
    if (choice !== MENU_ID) return false
    setState({ page: id, on: !on, at: Date.now() })
    return true
  }
  const message = (m: { type: string }): boolean => {
    const said = m as SuggestMessage
    if (said.type === 'suggesting') {
      setState((now) => ({ ...now, page: id, on: said.on }))
      return true
    }
    if (said.type === 'suggested') {
      if (!id) return true
      void send.run({ page: id, blocks: said.blocks satisfies { id: string; content: Inline[]; after?: string }[] }).then(
        (res) => {
          if (res.stale.length) void notify(words.notKept)
          void pending.refresh()
        },
        () => void notify(words.notSent),
      )
      return true
    }
    if (said.type === 'blockSuggested') {
      if (!id) return true
      void sendChange.run({ page: id, block: said.block, change: said.change }).then(
        () => {
          void notify(words.blockSuggested)
          void pending.refresh()
        },
        () => void notify(words.notSent),
      )
      return true
    }
    if (said.type === 'merged') {
      if (id && said.ids.length) void settle.run({ page: id, ids: said.ids }).then(() => pending.refresh(), () => {})
      return true
    }
    return false
  }
  return { props, menu, select, message, on }
}
