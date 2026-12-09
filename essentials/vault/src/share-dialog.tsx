import { useEffect, useMemo, useRef, useState } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import { buildShareSnapshot, hasOneTimePassword, sealShare } from './crypto/share'
import type { Contents } from './item'
import type { Key, T } from './i18n'
import { sessionGeneration } from './session-state'
import { vaultActions } from './vault-api'
import { vaultMessage } from './vault-message'

type Vault = RecordOf<typeof app.collections.vaults>
type Item = RecordOf<typeof app.collections.items>

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

export const SHARE_EXPIRY_OPTIONS = [
  { value: '1h', key: 'shareExpiry1h', ms: HOUR_MS },
  { value: '1d', key: 'shareExpiry1d', ms: DAY_MS },
  { value: '7d', key: 'shareExpiry7d', ms: 7 * DAY_MS },
  { value: '14d', key: 'shareExpiry14d', ms: 14 * DAY_MS },
  { value: '30d', key: 'shareExpiry30d', ms: 30 * DAY_MS },
] as const satisfies ReadonlyArray<{ value: string; key: Key; ms: number }>

export type ShareExpiryChoice = (typeof SHARE_EXPIRY_OPTIONS)[number]['value']
export const DEFAULT_SHARE_EXPIRY: ShareExpiryChoice = '7d'

export function shareExpiryAt(choice: ShareExpiryChoice, now = Date.now()): string {
  const option = SHARE_EXPIRY_OPTIONS.find((item) => item.value === choice) ?? SHARE_EXPIRY_OPTIONS[2]
  return new Date(now + option.ms).toISOString()
}

export function ShareItemDialog({ open, vault, item, content, t, touch, onClose, onCreated }: {
  open: boolean
  vault: Vault | undefined
  item: Item | null
  content: Contents | null
  t: T
  touch: () => void
  onClose: () => void
  onCreated: () => void
}) {
  const client = useClient(app)
  const vaultAction = useMemo(() => vaultActions(client), [client])
  const [expiry, setExpiry] = useState<ShareExpiryChoice>(DEFAULT_SHARE_EXPIRY)
  const [oneTime, setOneTime] = useState(false)
  const [includeTotp, setIncludeTotp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [createdUrl, setCreatedUrl] = useState('')
  const attempt = useRef(0)

  useEffect(() => {
    attempt.current++
    setExpiry(DEFAULT_SHARE_EXPIRY)
    setOneTime(false)
    setIncludeTotp(false)
    setBusy(false)
    setError('')
    setCreatedUrl('')
  }, [open, vault?.id, item?.id])

  const hasOtp = content ? hasOneTimePassword(content) : false

  function close() {
    attempt.current++
    setCreatedUrl('')
    setError('')
    onClose()
  }

  async function create() {
    if (!vault || !item || !content || busy) return
    const generation = sessionGeneration()
    const current = ++attempt.current
    const stillActive = () => attempt.current === current && sessionGeneration() === generation
    setBusy(true)
    setError('')
    touch()
    try {
      const snapshot = buildShareSnapshot(content, { includeTotp: hasOtp && includeTotp })
      const keyId = crypto.randomUUID()
      const { payload, fragment } = await sealShare(snapshot, keyId)
      const expiresAt = shareExpiryAt(expiry)
      const result = await vaultAction('shareItem', {
        vault: vault.id,
        item: item.keyId,
        keyId,
        payload,
        expiresAt,
        ...(oneTime ? { maxOpens: 1 } : {}),
      })
      if (!stillActive()) return
      setCreatedUrl(`${result.url}#${fragment}`)
      onCreated()
    } catch (e) {
      if (stillActive()) setError(vaultMessage(e, t, 'somethingWrong'))
    } finally {
      if (stillActive()) setBusy(false)
    }
  }

  return <Dialog
    open={open && !!vault && !!item && !!content}
    title={t('shareItemTitle')}
    description={content?.title || undefined}
    dismissible={!busy}
    onClose={close}
    actions={createdUrl
      ? <>
        <Button icon="copy" variant="primary" copy={createdUrl} onPress={touch}>{t('shareCopyLink')}</Button>
        <Button onPress={close}>{t('done')}</Button>
      </>
      : <>
        <Button disabled={busy} onPress={close}>{t('cancel')}</Button>
        <Button variant="primary" loading={busy} onPress={() => void create()}>{t('shareCreateLink')}</Button>
      </>}
  >
    <Stack gap="lg">
      {error && <Banner tone="danger">{error}</Banner>}
      {createdUrl ? <>
        <Banner tone="info">{t('shareAnyoneWarning')}</Banner>
        <TextField label={t('shareLinkLabel')} value={createdUrl} multiline onChange={() => {}} />
        <Text size="sm" tone="muted">{t('shareShownOnce')}</Text>
      </> : <>
        <Select
          label={t('shareLinkExpiry')}
          value={expiry}
          disabled={busy}
          onChange={(value) => { touch(); setExpiry(value as ShareExpiryChoice) }}
          options={SHARE_EXPIRY_OPTIONS.map((option) => ({ value: option.value, label: t(option.key) }))}
        />
        <Switch
          label={t('shareOneTime')}
          checked={oneTime}
          disabled={busy}
          onChange={(checked) => { touch(); setOneTime(checked) }}
        />
        {hasOtp && <Switch
          label={t('shareIncludeOtp')}
          checked={includeTotp}
          disabled={busy}
          onChange={(checked) => { touch(); setIncludeTotp(checked) }}
        />}
        <Text size="sm" tone="muted">{t('shareSnapshotNote')}</Text>
      </>}
    </Stack>
  </Dialog>
}
