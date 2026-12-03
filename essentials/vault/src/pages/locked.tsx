import { VaultNotice, vaultMessage } from '../vault-message'
import { useEffect, useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Checkbox, deviceStore, EmptyState, Form, Heading, Page, Progress, Stack, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { Identity, type LockedProfile } from '../crypto/vault'
import { VaultSession } from '../crypto/session'
import { installSession, lockReason, lockSession, sessionGeneration } from '../session-state'
import { MIN_MASTER_PASSWORD, STRENGTH_TEXT, masterStrength } from '../strength'
import { canCreate, profileView, unlockFailure } from '../screen'
import { useT, type Key } from '../i18n'
import { applyPreferences, idleMinutes, idleText, savedPreferences, type SavedPreferences } from '../preferences'
import { readOpened, startOpened } from '../recent'
import { vaultActions } from '../vault-api'
import { readOwnerPins } from '../owner-pins'

const api = createClient(app)
const vaultAction = vaultActions(api)
const LOCKED_ITSELF = { idle: 'lockedIdle', away: 'lockedAway' } as const
const FACTS: Array<[Key, Key]> = [
  ['factOne', 'factOneText'],
  ['factDevice', 'factDeviceText'],
  ['factReset', 'factResetText'],
]

type Profile = { data: LockedProfile | null | undefined; loading: boolean; refreshing?: boolean; refresh: () => unknown; error?: { message: string } | null }

export function Locked({ profile, generation }: { profile: Profile; generation: number }) {
  const shell = useShellContext()
  const { t, locale } = useT()
  const saved = useReadAction<SavedPreferences | null>(app, 'getPreferences', {}, { collections: ['preferences'] })
  useEffect(() => applyPreferences(saved.data), [saved.data])
  const idle = idleText(idleMinutes(), locale)
  const [step, setStep] = useState(1)
  const [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState(false), [error, setError] = useState('')
  const alive = () => generation === sessionGeneration()
  const view = profileView(profile)
  const existing = view === 'unlock'
  const strength = masterStrength(password)
  const mismatch = !!confirmation && confirmation !== password
  const ready = existing ? !!password : canCreate(password, confirmation, understood)
  const reason = lockReason()

  async function unlock() {
    if (busy || !ready || (view !== 'unlock' && view !== 'setup')) return
    setBusy(true); setError(''); setWrong(false)
    const entered = new TextEncoder().encode(password)
    setPassword(''); setConfirmation('')
    let identity: Identity | undefined
    const fresh = vaultAction('getPreferences', {}).then((found) => ({ found }), () => null)
    try {
      if (!shell.user || shell.secureInput !== true || shell.foreground !== true) throw new VaultNotice('clientOutdated')
      if (profile.data && profile.data.personId !== shell.user.id) throw new VaultNotice('otherAccount')
      if (profile.data) identity = await Identity.unlock(profile.data, shell.user.id, entered)
      else {
        const created = await Identity.create(shell.user.id, entered)
        identity = created.identity
        if (!alive()) return
        await vaultAction('setupProfile', { format: created.profile.format, publicKey: created.profile.publicKey, salt: created.profile.salt, encryptedPrivateKey: JSON.stringify(created.profile.encryptedPrivateKey) })
      }
      const [latest, pins] = await Promise.all([
        fresh,
        shell.deviceStore ? readOwnerPins(identity, deviceStore).catch(() => undefined) : undefined,
      ])
      if (!alive()) return
      let opened: string[] | null = null
      if (latest) { try { opened = readOpened(identity, latest.found?.recent) } catch { opened = [] } }
      const next = new VaultSession(identity, idleMinutes() * 60_000, undefined, () => lockSession('idle'))
      identity = undefined
      startOpened(opened, (recent) => vaultAction('savePreferences', { ...savedPreferences(), recent }))
      installSession(next, pins)
    } catch (e) {
      if (!alive()) return
      if (unlockFailure(existing, e) === 'wrong') setWrong(true)
      else setError(vaultMessage(e, t, 'somethingWrong'))
    } finally { entered.fill(0); identity?.lock(); if (alive()) setBusy(false) }
  }

  if (view === 'loading') return <Page title={t('vault')} icon="lock"><Progress label={t('loading')} /></Page>
  if (view === 'error') return <Page title={t('vault')} icon="lock">
    <Stack>
      <EmptyState icon="lock" title={t('profileLoadFailed')} description={profile.error ? vaultMessage(profile.error, t) : t('somethingWrong')} />
      <Button icon="rotate" onPress={() => void profile.refresh()}>{t('retryProfile')}</Button>
    </Stack>
  </Page>
  const problem = error
  return <Page title={t('vault')} icon="lock" subtitle={existing ? t('locked') : t('tagline')}>
    {problem && <Banner tone="danger">{problem}</Banner>}
    <Card><Stack gap="lg">
      {existing && reason && <Banner tone="info">{t(LOCKED_ITSELF[reason], { time: idle })}</Banner>}
      {!existing && <><Text size="sm" tone="muted">{t('stepOf', { step })}</Text>
        <Text size="sm" tone="muted">{t('setupBackgroundLock')}</Text></>}
      <Heading>{existing ? t('unlockVault') : step === 1 ? t('setUpMaster') : t('chooseMaster')}</Heading>
      {!existing && step === 1
        ? <Stack gap="lg">
          {FACTS.map(([fact, detail]) => <Stack key={fact} gap="xs"><Text weight="semibold">{t(fact)}</Text><Text tone="muted">{t(detail)}</Text></Stack>)}
          <Button variant="primary" onPress={() => setStep(2)}>{t('continue')}</Button>
        </Stack>
        : <Form onSubmit={() => void unlock()}><Stack gap="lg">
          <Stack>
            <TextField label={t('masterPassword')} type="password" autoFocus value={password} onChange={(value) => { setWrong(false); setPassword(value) }} disabled={busy} error={wrong ? t('wrongPassword') : undefined} description={existing ? undefined : t('masterHint', { n: MIN_MASTER_PASSWORD })} />
            {!existing && !!password && <Stack gap="xs">
              <Progress value={strength.score} max={3} tone={strength.tone} label={t('passwordStrength')} />
              <Stack direction="horizontal" justify="between"><Text size="sm" tone={strength.tone}>{t(STRENGTH_TEXT[strength.label])}</Text><Text size="sm" tone="muted">{t('characters', { n: [...password].length })}</Text></Stack>
            </Stack>}
          </Stack>
          {!existing && <TextField label={t('typeAgain')} type="password" value={confirmation} onChange={setConfirmation} disabled={busy} error={mismatch ? t('passwordsDiffer') : undefined} />}
          {!existing && <Checkbox label={t('understood')} checked={understood} onChange={setUnderstood} />}
          <Button type="submit" variant="primary" icon="unlock" loading={busy} disabled={!ready}>{existing ? t('unlock') : t('createMaster')}</Button>
          {existing && <Text size="sm" tone="muted">{t('relocks', { time: idle })}</Text>}
        </Stack></Form>}
    </Stack></Card>
  </Page>
}
