import { useCallback, useEffect, useRef, useState } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import type { AppNotification } from '@openbase/app-sdk'
import app from '../openbase.app'
import { noticeGroup } from '../shared/teams'

const RELOAD_MS = 1500

type Activity = { items: AppNotification[]; unread: number; loading: boolean; refresh: () => void }

/** The person's notifications from this app, reloaded when messages or unread counts change. */
export function useActivity(opts: { unread?: boolean; limit?: number } = {}): Activity {
  const client = useClient(app)
  const [state, setState] = useState<{ items: AppNotification[]; unread: number; loading: boolean }>({ items: [], unread: 0, loading: true })
  const { unread, limit = 50 } = opts
  const load = useCallback(() => {
    client.notifications.list({ limit, ...(unread ? { unread: true } : {}) }).then(
      (page) => setState({ items: page.items, unread: page.unread, loading: false }),
      () => setState((s) => ({ ...s, loading: false })),
    )
  }, [client, unread, limit])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    load()
    const off = client.live.subscribe((signal) => {
      if (signal.type === 'change' && signal.collection !== 'messages' && signal.collection !== 'unread' && signal.collection !== 'states') return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(load, RELOAD_MS)
    })
    return () => {
      off()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [client, load])
  return { ...state, refresh: load }
}

/** Opening a conversation reads its notifications on every device. */
export function useReadNotices(channel: string | null, newest: string | undefined) {
  const client = useClient(app)
  useEffect(() => {
    if (channel) void client.notifications.read({ group: noticeGroup(channel) }).catch(() => undefined)
  }, [client, channel, newest])
}
