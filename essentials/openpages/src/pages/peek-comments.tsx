import { useState, type ReactNode } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import app from '../../openbase.app'
import type { CommentsResult } from '../../server/index'
import { useStrings } from '../i18n'
import { useConfirm } from '../shared'
import { CommentsPanel } from './comments-panel'
import { propertyThreads } from './row-extras'
import { aboutPages } from '../live-touches'

type Commenting = { onComment?: (property: string) => void; threads?: Record<string, number> }

export function PeekRow({ page, run, children }: { page: string; run: (call: () => Promise<unknown>) => Promise<void>; children: (commenting: Commenting) => ReactNode }) {
  const t = useStrings()
  const { dialog, confirm } = useConfirm(t)
  const comments = useReadAction<CommentsResult>(app, 'comments', { page }, { collections: ['comments'], touches: aboutPages([page]) })
  const [about, setAbout] = useState<{ property: string; at: number } | null>(null)
  const [thread, setThread] = useState<string | null>(null)
  const list = comments.data?.comments ?? []
  const onComment = (property: string) => {
    const open = list.filter((c) => !c.thread && c.property === property && !c.resolved)
    setThread(open.length === 1 ? open[0]!.id : null)
    setAbout({ property, at: Date.now() })
  }
  return (
    <>
      {children(comments.data?.commenting ? { onComment, threads: propertyThreads(list) } : {})}
      {about ? (
        <CommentsPanel
          t={t}
          page={page}
          active
          commenting={comments.data?.commenting === true}
          comments={list}
          refresh={comments.refresh}
          run={run}
          confirm={confirm}
          anchor={null}
          onAnchorDone={() => {}}
          thread={thread}
          onThread={setThread}
          onShow={() => {}}
          row
          aboutProperty={about}
        />
      ) : null}
      {dialog}
    </>
  )
}
