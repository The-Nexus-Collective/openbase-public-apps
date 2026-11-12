import { useEffect, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Form, Link, List, ListItem, Page, Properties, Property, Section, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { parseSenders } from '../../shared/settings'
import { useFormat, useStrings } from '../i18n'

type Info = { certificate: { fingerprint: string; validUntil: string; der: string } | null }

/** Where links point, which shared mailbox sends, defaults for new documents and the workspace's certificate. */
export function SettingsPage() {
  const t = useStrings()
  const f = useFormat()
  const me = useMe(app)
  const settings = useCollection(app, 'settings', { where: { scope: 'site' }, limit: 1 })
  const info = useReadAction<Info>(app, 'settings', {}, { collections: ['keys'] })
  const check = useAction(app, 'checkMail')
  const current = settings.items[0]
  const senders = parseSenders(current?.senders)
  const [form, setForm] = useState({ siteUrl: '', fromAddress: '', remindEvery: '3', expiresIn: '30' })
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (current) setForm({ siteUrl: current.siteUrl ?? '', fromAddress: current.fromAddress ?? '', remindEvery: String(current.remindEvery ?? 3), expiresIn: String(current.expiresIn ?? 30) })
  }, [current?.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const admin = !!me.access?.isAdmin
  const siteValid = !form.siteUrl.trim() || /^https:\/\/[^\s/]+/i.test(form.siteUrl.trim())
  const cert = info.data?.certificate

  const save = async () => {
    if (!siteValid) return
    setSaving(true)
    const patch = {
      siteUrl: form.siteUrl.trim().replace(/\/+$/, '') || null,
      fromAddress: form.fromAddress.trim().toLowerCase() || null,
      remindEvery: Math.max(0, Math.min(30, Math.round(Number(form.remindEvery) || 0))),
      expiresIn: Math.max(1, Math.min(365, Math.round(Number(form.expiresIn) || 30))),
    }
    try {
      if (current) await settings.update(current.id, patch)
      else await settings.insert({ scope: 'site', ...patch })
      void notify(t.common.saved)
    } catch {
      void notify(t.common.error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Page title={t.titles.settings}>
      <Stack gap="xl">
        <Form onSubmit={() => void save()}>
          <Stack gap="md">
            <TextField label={t.settings.siteUrl} description={t.settings.siteUrlHint} type="url" value={form.siteUrl} onChange={(v) => setForm((x) => ({ ...x, siteUrl: v }))} disabled={!admin} error={siteValid ? undefined : 'https://…'} />
            <TextField label={t.settings.fromAddress} description={t.settings.fromAddressHint} type="email" value={form.fromAddress} onChange={(v) => setForm((x) => ({ ...x, fromAddress: v }))} disabled={!admin} />
            <Text weight="semibold">{t.settings.defaults}</Text>
            <Stack direction="horizontal" gap="md" wrap>
              <TextField label={t.settings.remindEvery} type="number" min="0" max="30" value={form.remindEvery} onChange={(v) => setForm((x) => ({ ...x, remindEvery: v }))} disabled={!admin} />
              <TextField label={t.settings.expiresIn} type="number" min="1" max="365" value={form.expiresIn} onChange={(v) => setForm((x) => ({ ...x, expiresIn: v }))} disabled={!admin} />
            </Stack>
            {admin ? (
              <Stack direction="horizontal">
                <Button variant="primary" type="submit" loading={saving} disabled={!siteValid}>
                  {t.settings.save}
                </Button>
              </Stack>
            ) : null}
          </Stack>
        </Form>
        <Section
          title={t.settings.mailboxes}
          description={t.settings.mailboxesHint}
          actions={
            admin ? (
              <Button size="sm" variant="secondary" icon="refresh" loading={check.loading || (!!current && !current.checkedAt)} onPress={() => void check.run({})}>
                {t.settings.check}
              </Button>
            ) : undefined
          }
        >
          {senders.length ? (
            <List>
              {senders.map((m) => (
                <ListItem key={m.addresses.join(',')} title={m.name} subtitle={m.addresses.join(', ')} icon="mail" />
              ))}
            </List>
          ) : current?.checkedAt ? (
            <Banner tone="warning">{t.settings.noMailbox}</Banner>
          ) : (
            <Banner tone="info">{t.settings.notChecked}</Banner>
          )}
        </Section>
        <Section title={t.settings.certificate} description={t.settings.certificateHint}>
          {cert ? (
            <Stack gap="sm">
              <Properties>
                <Property label={t.settings.fingerprint} value={cert.fingerprint} readOnly />
                <Property label={t.settings.validUntil} value={f.day(cert.validUntil)} readOnly />
              </Properties>
              <Stack direction="horizontal">
                <Button size="sm" variant="secondary" icon="copy" copy={`-----BEGIN CERTIFICATE-----\n${cert.der.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END CERTIFICATE-----\n`}>
                  {t.settings.downloadCertificate}
                </Button>
              </Stack>
            </Stack>
          ) : (
            <Text tone="muted">{t.settings.noCertificate}</Text>
          )}
        </Section>
        <Link to="/licenses">{t.settings.licenses}</Link>
      </Stack>
    </Page>
  )
}
