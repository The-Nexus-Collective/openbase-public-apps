import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, notify, Page, Progress, Select, Stack, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { HookRow, WebhookRow, Webhooks } from '../../shared/teams'
import { HookAddress } from '../components/details'
import { useT } from '../i18n'
import { errorText } from '../teams'

/** The webhooks of all channels in one place: connect one to a channel, see who added it and disconnect it. */
export function WebhooksPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const found = useReadAction<Webhooks>(app, 'webhooks', {}, { collections: ['channels', 'memberships'] })
  const create = useAction<{ url: string; hook: HookRow }>(app, 'createHook')
  const revoke = useAction(app, 'revokeHook')
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<WebhookRow | null>(null)
  const [name, setName] = useState('')
  const [channel, setChannel] = useState('')
  const [made, setMade] = useState<{ url: string; name: string } | null>(null)
  const view = found.data
  if (!view) return found.error ? <EmptyState icon="link" title={t('notFound')} description={errorText(found.error, t)} /> : <Progress label={t('loading')} />

  const fail = (err: unknown) => notify({ message: errorText(err, t), tone: 'danger' })
  const ready = Boolean(name.trim() && channel)
  const close = () => {
    setAdding(false)
    setName('')
    setChannel('')
  }
  const connect = async () => {
    if (!ready || create.loading) return
    try {
      const r = await create.run({ channel, name })
      if (r) setMade({ url: r.url, name: r.hook.name })
      close()
      await found.refresh()
    } catch (err) {
      fail(err)
    }
  }
  const disconnect = async (h: WebhookRow) => {
    try {
      await revoke.run({ channel: h.channel, id: h.id })
      setRemoving(null)
      await found.refresh()
    } catch (err) {
      fail(err)
    }
  }
  return (
    <Page
      title={t('webhooks')}
      icon="link"
      width="wide"
      actions={view.channels.length ? <Button variant="primary" icon="add" onPress={() => setAdding(true)}>{t('webhooksAdd')}</Button> : null}
    >
      <Stack gap="md">
        <Text tone="muted">{t('webhooksIntro')}</Text>
        {view.channels.length ? null : <Text tone="muted">{t('webhooksNoChannel')}</Text>}
        {made ? <HookAddress {...made} onDone={() => setMade(null)} /> : null}
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'channel', label: t('channel') },
            { key: 'createdBy', label: t('webhooksAddedBy'), type: 'person' },
            { key: 'createdAt', label: t('webhooksAddedAt'), type: 'date' },
            { key: 'lastUsedAt', label: t('webhooksLastUsed'), type: 'relative' },
          ]}
          rows={view.items.map((h) => ({ id: h.id, name: h.name, channel: h.channelName === null ? t('webhooksPrivate') : `#${h.channelName}`, createdBy: h.createdBy, createdAt: h.createdAt, lastUsedAt: h.lastUsedAt }))}
          emptyText={t('webhooksEmpty')}
          rowActions={[{ id: 'revoke', label: t('disconnect'), icon: 'trash', tone: 'danger' }]}
          rowActionsFor={Object.fromEntries(view.items.filter((h) => !h.removable).map((h) => [h.id, { only: [] }]))}
          onRowAction={({ rowId }) => setRemoving(view.items.find((h) => h.id === rowId && h.removable) ?? null)}
          onRowPress={(id) => {
            const h = view.items.find((i) => i.id === id)
            if (h && h.channelName !== null) navigate(`/c/${h.channel}`)
          }}
        />
      </Stack>
      <Dialog
        open={adding}
        title={t('webhooksAdd')}
        onClose={close}
        actions={
          <>
            <Button variant="ghost" onPress={close}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!ready} onPress={() => void connect()}>{t('connect')}</Button>
          </>
        }
      >
        <Form onSubmit={() => void connect()}>
          <Stack gap="md">
            <TextField label={t('integrationName')} value={name} onChange={setName} autoFocus />
            <Select label={t('channel')} value={channel} options={view.channels.map((c) => ({ value: c.id, label: `#${c.name}` }))} searchable onChange={setChannel} />
          </Stack>
        </Form>
      </Dialog>
      <Dialog
        open={Boolean(removing)}
        title={t('webhooksRemoveTitle', { name: removing?.name ?? '' })}
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setRemoving(null)}>{t('cancel')}</Button>
            <Button variant="danger" loading={revoke.loading} onPress={() => removing && void disconnect(removing)}>{t('disconnect')}</Button>
          </>
        }
      >
        <Text>{t('webhooksRemoveText')}</Text>
      </Dialog>
    </Page>
  )
}
