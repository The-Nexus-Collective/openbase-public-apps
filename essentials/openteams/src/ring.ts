import { useEffect } from 'react'
import { notify, useNavigate } from '@openbase/app-sdk/ui'
import { RING_SECONDS, type ChannelRow, type Sidebar } from '../shared/teams'
import type { T } from './i18n'

/** Huddles that rang in this window already, so each rings once. */
const rung = new Set<string>()
/** A huddle that started longer ago when the window first sees it does not ring: the app was closed then. */
const RING_WITHIN_MS = 60_000

/**
 * A huddle started in a direct message between two rings the other person, as Slack does: the
 * shell's notice with *Join* for as long as a huddle rings; closing it is *Not now* for this
 * window only, since the notice cannot carry a second button.
 */
export function useRing(sidebar: Sidebar | null, name: (c: ChannelRow) => string, t: T): void {
  const navigate = useNavigate()
  useEffect(() => {
    for (const c of [...(sidebar?.direct ?? []), ...(sidebar?.starred ?? [])]) {
      const ring = c.ring
      if (!ring || rung.has(ring.session)) continue
      rung.add(ring.session)
      if (Date.now() - Date.parse(ring.at) > RING_WITHIN_MS) continue
      void notify({ message: t('ringing', { name: name(c) }), action: t('joinHuddle'), duration: RING_SECONDS }).then((answer) => {
        if (answer === 'action') navigate(`/h/${c.id}`)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebar])
}
