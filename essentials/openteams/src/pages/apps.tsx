import { useState } from 'react'
import { useAction, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Dialog, EmptyState, Form, Menu, notify, Page, Progress, Section, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { OpenbaseAppRequest, SlackAppAdmin } from '../../shared/teams'
import { useT } from '../i18n'
import { errorText } from '../teams'

type Admin = { apps: SlackAppAdmin[]; apiBase: string }

/** Where an admin adds a Slack app by its manifest, gets its token once and sees what it may do. */
export function AppsPage() {
  const { t, locale } = useT()
  const me = useMe(app)
  const found = useReadAction<Admin>(app, 'slackAppsAdmin', {}, { collections: ['slackApps', 'appChannels'] })
  const asking = useReadAction<OpenbaseAppRequest[]>(app, 'openbaseAppRequests', {}, { collections: ['slackApps'] })
  const allow = useAction(app, 'addOpenbaseApp')
  const add = useAction(app, 'addSlackApp')
  const update = useAction(app, 'updateSlackApp')
  const verify = useAction(app, 'verifySlackApp')
  const rotate = useAction(app, 'newSlackToken')
  const disable = useAction(app, 'disableSlackApp')
  const remove = useAction(app, 'removeSlackApp')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<SlackAppAdmin | null>(null)
  const [manifest, setManifest] = useState('')
  const [secret, setSecret] = useState('')
  const [token, setToken] = useState<{ name: string; token: string } | null>(null)
  if (me.access && !me.access.isAdmin) return <EmptyState icon="lock" title={t('appsAdminsOnly')} description={t('appsAdminsOnlyText')} />
  const view = found.data
  if (!view) return found.error ? <EmptyState icon="code" title={t('notFound')} description={errorText(found.error, t)} /> : <Progress label={t('loading')} />

  const fail = (err: unknown) => notify({ message: errorText(err, t), tone: 'danger' })
  const close = () => {
    setAdding(false)
    setEditing(null)
    setManifest('')
    setSecret('')
  }
  const save = async () => {
    try {
      if (editing) {
        await update.run({ id: editing.id, ...(manifest.trim() ? { manifest } : {}), ...(secret.trim() ? { signingSecret: secret } : {}) })
        notify({ message: t('appsSaved'), tone: 'success' })
      } else {
        const made = (await add.run({ manifest, signingSecret: secret })) as { app: SlackAppAdmin; token: string }
        setToken({ name: made.app.name, token: made.token })
      }
      close()
      await found.refresh()
    } catch (err) {
      fail(err)
    }
  }
  const check = async (a: SlackAppAdmin) => {
    try {
      const r = (await verify.run({ id: a.id })) as { ok: boolean; problem: string | null }
      notify({ message: r.ok ? t('appsVerified') : `${t('appsNotVerified')}: ${r.problem ?? ''}`, tone: r.ok ? 'success' : 'danger' })
      await found.refresh()
    } catch (err) {
      fail(err)
    }
  }
  const newToken = async (a: SlackAppAdmin) => {
    try {
      const r = (await rotate.run({ id: a.id })) as { token: string }
      setToken({ name: a.name, token: r.token })
      await found.refresh()
    } catch (err) {
      fail(err)
    }
  }
  const switchOff = async (a: SlackAppAdmin) => {
    try {
      await disable.run({ id: a.id })
      await found.refresh()
    } catch (err) {
      fail(err)
    }
  }
  const admit = async (r: OpenbaseAppRequest) => {
    try {
      await allow.run({ app: r.id })
      notify({ message: t('appsAllowed', { name: r.name }), tone: 'success' })
      await Promise.all([found.refresh(), asking.refresh()])
    } catch (err) {
      fail(err)
    }
  }
  const drop = async (a: SlackAppAdmin) => {
    try {
      await remove.run({ id: a.id })
      await found.refresh()
    } catch (err) {
      fail(err)
    }
  }
  return (
    <Page title={t('appsTitle')} icon="code" actions={<Button variant="primary" icon="plus" onPress={() => setAdding(true)}>{t('appsAdd')}</Button>}>
      <Stack gap="md">
        <Text tone="muted">{t('appsIntro')}</Text>
        <Section title={t('appsApiBase')}>
          <Stack gap="sm">
            <Text>{view.apiBase}</Text>
            <Text tone="muted">{t('appsApiBaseText')}</Text>
            <Button icon="copy" copy={view.apiBase}>{t('appsCopy')}</Button>
          </Stack>
        </Section>
        {token ? (
          <Banner tone="warning" title={t('appsTokenOnce', { name: token.name })}>
            <Stack gap="sm">
              <Text>{token.token}</Text>
              <Stack direction="horizontal" gap="sm">
                <Button icon="copy" copy={token.token}>{t('appsCopy')}</Button>
                <Button variant="ghost" onPress={() => setToken(null)}>{t('appsTokenDone')}</Button>
              </Stack>
            </Stack>
          </Banner>
        ) : null}
        {asking.data?.length ? (
          <Section title={t('appsWorkspaceRequests')} description={t('appsWorkspaceRequestsText')}>
            <Stack gap="sm">
              {asking.data.map((r) => (
                <Stack key={r.id} direction="horizontal" gap="sm" align="center" justify="between">
                  <Stack gap="xs">
                    <Text>{r.name}</Text>
                    <Text tone="muted" size="sm">{`${t('appsScopes')}: ${r.scopes.join(', ')}`}</Text>
                  </Stack>
                  <Button variant="primary" loading={allow.loading} onPress={() => void admit(r)}>{t('appsAllow')}</Button>
                </Stack>
              ))}
            </Stack>
          </Section>
        ) : null}
        {view.apps.length ? (
          view.apps.map((a) => (
            <Section
              key={a.id}
              title={a.name}
              description={[a.description, t('appsInChannels', { n: String(a.channels) })].filter(Boolean).join(' · ')}
              actions={
                <Menu
                  items={[
                    ...(a.openbase ? [] : [{ id: 'edit', label: t('appsEdit'), icon: 'edit' }]),
                    ...(a.eventsUrl ? [{ id: 'verify', label: t('appsVerify'), icon: 'check' }] : []),
                    ...(a.openbase ? [] : [{ id: 'token', label: t('appsNewToken'), icon: 'key' }]),
                    ...(a.disabled ? [] : [{ id: 'off', label: t('appsSwitchOff'), icon: 'pause' }]),
                    { id: 'remove', label: t('appsRemove'), icon: 'trash', tone: 'danger' as const },
                  ]}
                  onSelect={(entry) => {
                    if (entry === 'edit') setEditing(a)
                    if (entry === 'verify') void check(a)
                    if (entry === 'token') void newToken(a)
                    if (entry === 'off') void switchOff(a)
                    if (entry === 'remove') void drop(a)
                  }}
                />
              }
            >
              <Stack gap="xs">
                <Text tone="muted" size="sm">
                  {a.disabled ? t('appsOff') : a.openbase ? t('appsWorkspaceApp') : a.verifiedAt ? `${t('appsVerifiedAt')} ${new Date(a.verifiedAt).toLocaleDateString(locale)}` : a.eventsUrl ? t('appsUnverified') : t('appsNoEvents')}
                </Text>
                <Stack direction="horizontal" gap="xs" wrap>
                  {a.origins.map((o) => (
                    <Badge key={o.origin} tone={o.status === 'approved' ? 'success' : o.status === 'rejected' ? 'danger' : 'warning'}>
                      {`${new URL(o.origin).host}: ${t(o.status === 'approved' ? 'appsOriginApproved' : o.status === 'rejected' ? 'appsOriginRejected' : 'appsOriginPending')}`}
                    </Badge>
                  ))}
                </Stack>
                {a.problem && !a.disabled ? (
                  <Banner tone="warning" title={t('appsProblem')}>
                    {`${a.problem}${a.problemAt ? ` (${new Date(a.problemAt).toLocaleString(locale)})` : ''}${a.pending ? ` · ${a.pending} ${t('appsPending')}` : ''}`}
                  </Banner>
                ) : null}
                {a.scopes.length ? <Text tone="muted" size="sm">{`${t('appsScopes')}: ${a.scopes.join(', ')}`}</Text> : null}
                {a.events.length ? <Text tone="muted" size="sm">{`${t('appsEvents')}: ${a.events.join(', ')}`}</Text> : null}
                {a.commands.length ? <Text tone="muted" size="sm">{`${t('appsCommands')}: ${a.commands.map((c) => c.command).join(', ')}`}</Text> : null}
              </Stack>
            </Section>
          ))
        ) : (
          <EmptyState icon="code" title={t('appsEmpty')} description={t('appsEmptyText')} />
        )}
      </Stack>
      <Dialog
        open={adding || Boolean(editing)}
        title={editing ? t('appsEditTitle', { name: editing.name }) : t('appsAddTitle')}
        size="lg"
        onClose={close}
        actions={
          <>
            <Button variant="ghost" onPress={close}>{t('cancel')}</Button>
            <Button variant="primary" loading={add.loading || update.loading} disabled={!editing && (!manifest.trim() || !secret.trim())} onPress={() => void save()}>
              {editing ? t('appsSave') : t('appsAdd')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void save()}>
          <Stack gap="md">
            <TextField label={t('appsManifest')} description={editing ? t('appsManifestKeep') : t('appsManifestText')} multiline value={manifest} onChange={setManifest} autoFocus />
            <TextField label={t('appsSecret')} description={editing ? t('appsSecretKeep') : t('appsSecretText')} type="password" value={secret} onChange={setSecret} />
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}
