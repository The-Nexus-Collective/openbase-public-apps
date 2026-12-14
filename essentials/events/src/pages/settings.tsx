import { useEffect, useState } from 'react'
import { useAction, useCollection, useMe } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Form, List, ListItem, Page, PeopleField, Section, Stack, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { parseSenders, siteBase } from '../../shared/settings'
import { useStrings } from '../i18n'

/** Where guests' links point, which shared mailbox sends, and who hears about new reservations. */
export function SettingsPage() {
  const t = useStrings()
  const me = useMe(app)
  const settings = useCollection(app, 'settings', { where: { scope: 'site' }, limit: 1 })
  const check = useAction(app, 'checkMail')
  const current = settings.items[0]
  const senders = parseSenders(current?.senders)
  const [form, setForm] = useState({ siteUrl: '', fromAddress: '', notify: [] as string[] })
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (current) setForm({ siteUrl: current.siteUrl ?? '', fromAddress: current.fromAddress ?? '', notify: current.notify ?? [] })
  }, [current?.version])
  const organizer = !!me.access && (me.access.isAdmin || me.access.roles.includes('organizer'))
  const siteValid = !form.siteUrl.trim() || !!siteBase(form.siteUrl)

  const save = async () => {
    if (!siteValid) return
    setSaving(true)
    const patch = { siteUrl: form.siteUrl.trim().replace(/\/+$/, '') || null, fromAddress: form.fromAddress.trim() || null, notify: form.notify }
    try {
      if (current) await settings.update(current.id, patch)
      else await settings.insert({ scope: 'site', ...patch })
      void notify(t.settings.saved)
    } catch {
      void notify(t.common.error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Page title={t.settings.title}>
      <Stack gap="xl">
        <Card padding="lg">
          <Form onSubmit={() => void save()}>
            <Stack gap="md">
              <TextField
                label={t.settings.siteUrl}
                description={t.settings.siteUrlHint}
                type="url"
                value={form.siteUrl}
                onChange={(v) => setForm((f) => ({ ...f, siteUrl: v }))}
                disabled={!organizer}
                error={siteValid ? undefined : 'https://…'}
              />
              <TextField
                label={t.settings.fromAddress}
                description={t.settings.fromAddressHint}
                type="email"
                value={form.fromAddress}
                onChange={(v) => setForm((f) => ({ ...f, fromAddress: v }))}
                disabled={!organizer}
              />
              <PeopleField label={t.settings.notify} value={form.notify} onChange={(v) => setForm((f) => ({ ...f, notify: v }))} disabled={!organizer} />
              {organizer ? (
                <Stack direction="horizontal">
                  <Button variant="primary" type="submit" loading={saving} disabled={!siteValid}>
                    {t.settings.save}
                  </Button>
                </Stack>
              ) : null}
            </Stack>
          </Form>
        </Card>
        <Section
          title={t.settings.mailboxes}
          actions={
            organizer ? (
              <Button
                size="sm"
                variant="secondary"
                icon="refresh"
                loading={check.loading || (!!current && !current.checkedAt)}
                onPress={() => void check.run({}).catch(() => notify(t.common.error))}
              >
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
      </Stack>
    </Page>
  )
}
