import { useState, type ReactNode } from 'react'
import { Badge, Button, Dialog, Text } from '@openbase/app-sdk/ui'
import type { Strings } from './i18n'

export type LinkedPage = { id: string; title: string; status: 'active' | 'archived' }

/** The body as people read it: provenance comments removed, [[slug]] links as the linked page's name. */
export function readableMarkdown(body: string, links: Record<string, LinkedPage> = {}): string {
  return body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\[([a-z0-9-]+)(?:\\?\|([^\]\n]+))?\]\]/g, (_m, slug: string, display?: string) => `**${display?.trim() || links[slug]?.title || slug}**`)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export const STATUS_TONE = {
  pending: 'info',
  processed: 'success',
  redundant: 'neutral',
  failed: 'danger',
  retracted: 'warning',
} as const

export type ContributionStatus = keyof typeof STATUS_TONE

export function StatusBadge({ status, t }: { status: ContributionStatus; t: Strings }) {
  return <Badge tone={STATUS_TONE[status]}>{t[`status_${status}`]}</Badge>
}

export function errorText(err: unknown, t: Strings): string {
  return err instanceof Error && err.message ? err.message : t.error
}

/** A question before a change that cannot be undone in one step. */
export function useConfirm(t: Strings) {
  const [ask, setAsk] = useState<{ text: string; confirm: string; danger?: boolean; run: () => Promise<unknown> } | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog: ReactNode = (
    <Dialog
      open={ask !== null}
      title={ask?.confirm ?? ''}
      size="sm"
      onClose={() => setAsk(null)}
      actions={
        <>
          <Button variant="ghost" onPress={() => setAsk(null)}>
            {t.cancel}
          </Button>
          <Button
            variant={ask?.danger ? 'danger' : 'primary'}
            loading={busy}
            onPress={() => {
              if (!ask) return
              setBusy(true)
              void ask
                .run()
                .catch(() => {})
                .finally(() => {
                  setBusy(false)
                  setAsk(null)
                })
            }}
          >
            {ask?.confirm ?? ''}
          </Button>
        </>
      }
    >
      <Text>{ask?.text ?? ''}</Text>
    </Dialog>
  )
  return { dialog, confirm: setAsk }
}
