import { useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { Banner, Button, Card, Checkbox, Form, Heading, Page, Progress, Stack, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { Identity, type LockedProfile } from '../crypto/vault'
import { VaultSession } from '../crypto/session'
import { installSession, lockReason, lockSession, sessionGeneration } from '../session-state'
import { MIN_MASTER_PASSWORD, passwordStrength } from '../strength'
import { canCreate, unlockFailure } from '../screen'

const api = createClient(app)
const IDLE_MINUTES = 5
const LOCKED_ITSELF = { idle: `Vault locked itself after ${IDLE_MINUTES} minutes without activity. Saved items are safe; unsaved changes were not kept.`, away: 'Vault locked itself when you left Openbase. Saved items are safe; unsaved changes were not kept.' }
const FACTS = [
  ['One password opens everything', 'You type it each time you unlock Vault.'],
  ['It never leaves this device', 'Openbase stores only encrypted data.'],
  ['Nobody can reset it', 'Not an admin, not Openbase. If you forget it, your vaults are lost.'],
]

type Profile = { data: LockedProfile | null | undefined; loading: boolean; error?: { message: string } | null }

export function Locked({ profile, generation }: { profile: Profile; generation: number }) {
  const shell = useShellContext()
  const [step, setStep] = useState(1)
  const [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState(false), [error, setError] = useState('')
  const alive = () => generation === sessionGeneration()
  const existing = !!profile.data
  const strength = passwordStrength(password)
  const mismatch = !!confirmation && confirmation !== password
  const ready = existing ? !!password : canCreate(password, confirmation, understood)
  const reason = lockReason()

  async function unlock() {
    if (busy || !ready) return
    setBusy(true); setError(''); setWrong(false)
    const entered = new TextEncoder().encode(password)
    setPassword(''); setConfirmation('')
    let identity: Identity | undefined
    try {
      if (!shell.user || shell.secureInput !== true || shell.foreground !== true) throw new Error('This Openbase client must be updated before unlocking Vault')
      if (profile.data && profile.data.personId !== shell.user.id) throw new Error('This Vault profile belongs to another account. Reload Openbase and try again.')
      if (profile.data) identity = await Identity.unlock(profile.data, shell.user.id, entered)
      else {
        const created = await Identity.create(shell.user.id, entered)
        identity = created.identity
        if (!alive()) return
        await api.action('setupProfile', { ...created.profile, personId: undefined, encryptedPrivateKey: JSON.stringify(created.profile.encryptedPrivateKey) })
      }
      if (!alive()) return
      const next = new VaultSession(identity, IDLE_MINUTES * 60_000, undefined, () => lockSession('idle'))
      identity = undefined
      installSession(next)
    } catch (e) {
      if (!alive()) return
      if (unlockFailure(existing, e) === 'wrong') setWrong(true)
      else setError(e instanceof Error ? e.message : 'Something went wrong. Try again.')
    } finally { entered.fill(0); identity?.lock(); if (alive()) setBusy(false) }
  }

  const problem = error || profile.error?.message
  return <Page title="Vault" icon="lock" subtitle={existing ? 'Locked' : profile.loading ? undefined : 'Passwords and notes, encrypted on this device'}>
    {problem && <Banner tone="danger">{problem}</Banner>}
    <Card><Stack gap="lg">
      {existing && reason && <Banner tone="info">{LOCKED_ITSELF[reason]}</Banner>}
      {!existing && !profile.loading && <Text size="sm" tone="muted">{`Step ${step} of 2`}</Text>}
      {profile.loading ? <Progress label="Loading" /> : <><Heading>{existing ? 'Unlock Vault' : step === 1 ? 'Set up your master password' : 'Choose your master password'}</Heading>
      {!existing && step === 1
        ? <Stack gap="lg">
          {FACTS.map(([fact, detail]) => <Stack key={fact} gap="xs"><Text weight="semibold">{fact}</Text><Text tone="muted">{detail}</Text></Stack>)}
          <Button variant="primary" disabled={profile.loading || !!profile.error} onPress={() => setStep(2)}>Continue</Button>
        </Stack>
        : <Form onSubmit={() => void unlock()}><Stack gap="lg">
          <Stack>
            <TextField label="Master password" type="password" autoFocus value={password} onChange={(value) => { setWrong(false); setPassword(value) }} disabled={profile.loading} error={wrong ? 'That password is not right. Try again.' : undefined} description={existing ? undefined : `At least ${MIN_MASTER_PASSWORD} characters. Four random words work well.`} />
            {!existing && !!password && <Stack gap="xs">
              <Progress value={strength.score} max={3} tone={strength.tone} label="Password strength" />
              <Stack direction="horizontal" justify="between"><Text size="sm" tone={strength.tone}>{strength.label}</Text><Text size="sm" tone="muted">{`${[...password].length} characters`}</Text></Stack>
            </Stack>}
          </Stack>
          {!existing && <TextField label="Type it again" type="password" value={confirmation} onChange={setConfirmation} disabled={busy} error={mismatch ? 'The two passwords are different.' : undefined} />}
          {!existing && <Checkbox label="I understand that nobody can recover this password for me" checked={understood} onChange={setUnderstood} />}
          <Button type="submit" variant="primary" icon="unlock" loading={busy} disabled={profile.loading || !!profile.error || !ready}>{existing ? 'Unlock' : 'Create master password'}</Button>
          {existing && <Text size="sm" tone="muted">{`Locks again after ${IDLE_MINUTES} minutes without activity, or when you leave Openbase.`}</Text>}
        </Stack></Form>}</>}
    </Stack></Card>
  </Page>
}
