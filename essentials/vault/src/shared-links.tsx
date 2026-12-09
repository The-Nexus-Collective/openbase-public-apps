import { useEffect, useMemo, useState } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Dialog, Section, Stack, Text } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { ListedShare } from './dtos'
import type { T } from './i18n'
import { vaultActions } from './vault-api'
import { vaultMessage } from './vault-message'

type Vault = RecordOf<typeof app.collections.vaults>
type Item = RecordOf<typeof app.collections.items>

export function SharedLinksSection({ vault, item, refreshKey, t, locale, name, touch }: {
  vault: Vault
  item: Item
  refreshKey: number
  t: T
  locale: string
  name: (person: string) => string
  touch: () => void
}) {
  const client = useClient(app)
  const vaultAction = useMemo(() => vaultActions(client), [client])
  const [shares, setShares] = useState<ListedShare[] | null>(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<ListedShare | null>(null)
  const [busy, setBusy] = useState(false)
  const [revokeError, setRevokeError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    setError('')
    void vaultAction('listShares', { vault: vault.id, item: item.keyId }).then(
      ({ items }) => { if (active) setShares(items) },
      (e: unknown) => { if (active) setError(vaultMessage(e, t, 'somethingWrong')) },
    )
    return () => { active = false }
  }, [vault.id, item.keyId, refreshKey, reload])

  useEffect(() => {
    setShares(null)
    setConfirm(null)
    setRevokeError('')
  }, [vault.id, item.keyId])

  async function revoke(target: ListedShare) {
    if (busy) return
    setBusy(true)
    setRevokeError('')
    touch()
    try {
      await vaultAction('revokeShare', { id: target.id })
      setConfirm(null)
      setShares((old) => old ? old.filter((s) => s.id !== target.id) : old)
      setReload((n) => n + 1)
    } catch (e) {
      setRevokeError(vaultMessage(e, t, 'somethingWrong'))
    } finally {
      setBusy(false)
    }
  }

  const formatDate = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })

  return <Section title={t('sharedLinks')}>
    <Stack gap="sm">
      {error && <Banner tone="danger">{error}</Banner>}
      {shares === null && !error && <Text size="sm" tone="muted">{t('sharedLinksLoading')}</Text>}
      {shares && shares.length === 0 && !error && <Text size="sm" tone="muted">{t('sharedLinksEmpty')}</Text>}
      {shares?.map((share) => <Card key={share.id}>
        <Stack direction="horizontal" justify="between" align="start" wrap>
          <Stack gap="xs" grow>
            <Text size="sm">{t('sharedByOn', { name: share.createdBy ? name(share.createdBy) : t('someone'), date: formatDate(share.createdAt) })}</Text>
            <Text size="sm" tone="muted">{t('sharedExpiresOn', { date: formatDate(share.expiresAt) })}</Text>
            {share.maxOpens === 1 && <Stack direction="horizontal">
              <Badge tone={share.opened > 0 ? 'warning' : 'info'}>
                {share.opened > 0 ? t('shareViewOnceOpened') : t('shareViewOnceNotOpened')}
              </Badge>
            </Stack>}
          </Stack>
          <Button variant="danger" size="sm" disabled={busy} onPress={() => { touch(); setRevokeError(''); setConfirm(share) }}>
            {t('shareRevoke')}
          </Button>
        </Stack>
      </Card>)}
    </Stack>
    <Dialog
      open={confirm !== null}
      title={t('shareRevokeTitle')}
      dismissible={!busy}
      onClose={() => { if (!busy) { setConfirm(null); setRevokeError('') } }}
      actions={<>
        <Button disabled={busy} onPress={() => { setConfirm(null); setRevokeError('') }}>{t('cancel')}</Button>
        <Button variant="danger" loading={busy} onPress={() => { if (confirm) void revoke(confirm) }}>{t('shareRevoke')}</Button>
      </>}
    >
      <Stack gap="sm">
        {revokeError && <Banner tone="danger">{revokeError}</Banner>}
        <Text>{t('shareRevokeText')}</Text>
      </Stack>
    </Dialog>
  </Section>
}
