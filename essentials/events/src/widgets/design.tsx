import { useCollection } from '@openbase/app-sdk/react'
import { Badge, Button, RichText, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DESIGN_STALE_MS } from '../../shared/doc'
import { fill, useStrings } from '../i18n'

/** A version of an event page in the assistant chat: designing, its answer once ready, or why it failed. */
export function DesignWidget({ event, version }: { event: string; version: number }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { items, loading } = useCollection(app, 'designs', { where: { event, number: version }, limit: 1 })
  const d = items[0]
  if (!d) return loading ? null : <Text tone="muted">{t.common.error}</Text>
  const stale = d.status === 'working' && Date.now() - new Date(d.createdAt).getTime() > DESIGN_STALE_MS
  const status = stale ? 'failed' : d.status
  const changes = d.changes ? `\n\n**${t.design.changes}**\n${d.changes.split('\n').map((c) => `- ${c}`).join('\n')}` : ''
  return (
    <Stack gap="sm">
      <Stack direction="horizontal" gap="sm" align="center" justify="between">
        <Badge tone={status === 'ready' ? 'success' : status === 'failed' ? 'danger' : 'neutral'}>{fill(t.design.version, { n: d.number })}</Badge>
        {status === 'ready' ? (
          <Button size="sm" variant="secondary" icon="eye" onPress={() => navigate(`/events/${d.event}`)}>
            {t.design.openEditor}
          </Button>
        ) : null}
      </Stack>
      {status === 'working' ? <Text tone="muted">{t.design.working}</Text> : null}
      {status === 'failed' ? <Text tone="danger">{`${t.design.failed} ${t.design.errors[stale ? 'timeout' : (d.error ?? 'failed')] ?? t.design.errors.failed}`}</Text> : null}
      {status === 'ready' && (d.reply || changes) ? <RichText size="sm" value={`${d.reply ?? ''}${changes}`} /> : null}
    </Stack>
  )
}
