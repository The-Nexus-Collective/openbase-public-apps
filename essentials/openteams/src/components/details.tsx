import { useEffect, useState } from 'react'
import { useAction, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, List, ListItem, notify, PeopleField, Section, Stack, Switch, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ChannelDetail, HookRow } from '../../shared/teams'
import { useT } from '../i18n'
import { errorText, inConversation } from '../teams'

export function DetailsDialog({ channel, open, onClose }: { channel: ChannelDetail; open: boolean; onClose: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const { name } = usePeople(app, { ids: channel.members.map((m) => m.person) })
  const update = useAction(app, 'updateChannel')
  const add = useAction(app, 'addMembers')
  const member = useAction(app, 'removeMember')
  const mandate = useAction(app, 'setMandatory')
  const [form, setForm] = useState({ name: channel.name, topic: channel.topic, purpose: channel.purpose, public: channel.public })
  const [people, setPeople] = useState<string[]>([])
  useEffect(() => {
    if (open) setForm({ name: channel.name, topic: channel.topic, purpose: channel.purpose, public: channel.public })
  }, [open, channel.name, channel.topic, channel.purpose, channel.public])

  const run = async (call: Promise<unknown>) => {
    try {
      await call
      return true
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
      return false
    }
  }

  const saveSettings = async () => {
    const patch: Record<string, unknown> = { id: channel.id }
    if (form.topic !== channel.topic) patch.topic = form.topic
    if (channel.admin && form.name !== channel.name) patch.name = form.name
    if (channel.admin && form.purpose !== channel.purpose) patch.purpose = form.purpose
    if (channel.admin && form.public !== channel.public) patch.public = form.public
    if (Object.keys(patch).length > 1 && (await run(update.run(patch)))) onClose()
  }

  const direct = channel.kind === 'direct'
  return (
    <Dialog open={open} side="right" size="md" modal={false} title={t('details')} onClose={onClose}>
      <Stack gap="lg">
        {!direct && (
          <Section title={t('details')}>
            <Stack>
              <TextField label={t('name')} value={form.name} disabled={!channel.admin || channel.archived} onChange={(v) => setForm({ ...form, name: v })} />
              <TextField label={t('topic')} value={form.topic} disabled={!channel.member || channel.archived} onChange={(v) => setForm({ ...form, topic: v })} />
              <TextField label={t('purpose')} multiline value={form.purpose} disabled={!channel.admin || channel.archived} onChange={(v) => setForm({ ...form, purpose: v })} />
              <Switch label={t('isPublic')} checked={form.public} disabled={!channel.admin || channel.archived || channel.mandatory} onChange={(v) => setForm({ ...form, public: v })} />
              {channel.canMandate && !channel.archived ? (
                <Switch label={t('mandatory')} description={t('mandatoryText')} checked={channel.mandatory} disabled={mandate.loading} onChange={(v) => void run(mandate.run({ id: channel.id, mandatory: v }))} />
              ) : (
                channel.mandatory && <Text tone="muted">{t('mandatoryHint')}</Text>
              )}
              {channel.member && !channel.archived && (
                <Stack direction="horizontal" justify="end">
                  <Button variant="primary" loading={update.loading} onPress={() => void saveSettings()}>
                    {t('saveChanges')}
                  </Button>
                </Stack>
              )}
            </Stack>
          </Section>
        )}
        <Section title={`${t('members')} · ${channel.members.length}`}>
          {!direct && channel.member && !channel.archived && (
            <Stack direction="horizontal" align="end">
              <PeopleField label={t('addPeople')} value={people} onChange={setPeople} />
              <Button
                disabled={!people.length}
                loading={add.loading}
                onPress={() => void run(add.run({ id: channel.id, people })).then((ok) => ok && setPeople([]))}
              >
                {t('add')}
              </Button>
            </Stack>
          )}
          <List>
            {channel.members.map((m) => (
              <ListItem
                key={m.person}
                person={m.person}
                title={name(m.person) || '…'}
                {...(m.role === 'admin' && !direct ? { meta: t('admin') } : {})}
                {...(channel.admin && m.person !== user?.id
                  ? {
                      menu: [
                        m.role === 'admin' ? { id: 'member', label: t('removeAdmin'), icon: 'user' } : { id: 'admin', label: t('makeAdmin'), icon: 'users' },
                        ...(channel.mandatory ? [] : [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' as const }]),
                      ],
                      onMenuSelect: (id: string) =>
                        void run(member.run(id === 'remove' ? { id: channel.id, person: m.person } : { id: channel.id, person: m.person, role: id })),
                    }
                  : {})}
                onPress={() => m.person !== user?.id && navigate(`/dm/${m.person}`)}
              />
            ))}
          </List>
        </Section>
        {!direct && (channel.member || channel.canConnectHook) && <Integrations channel={channel} open={open} />}
      </Stack>
    </Dialog>
  )
}

/** The address of a new integration, shown this once. */
export function HookAddress({ name, url, onDone }: { name: string; url: string; onDone: () => void }) {
  const { t } = useT()
  return (
    <Banner tone="success" title={`${name} · ${t('integrationUrl')}`}>
      <Stack>
        <Text tone="muted">{t('integrationUrlText')}</Text>
        <TextField label={t('integrationUrl')} value={url} disabled />
        <Stack direction="horizontal" justify="end" gap="sm">
          <Button icon="copy" copy={url}>{t('copy')}</Button>
          <Button variant="primary" onPress={onDone}>{t('done')}</Button>
        </Stack>
      </Stack>
    </Banner>
  )
}

function Integrations({ channel, open }: { channel: ChannelDetail; open: boolean }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const hooks = useReadAction<HookRow[]>(app, 'hooks', open ? { channel: channel.id } : null, { collections: ['messages'], touches: inConversation(channel.id) })
  const { name: personName } = usePeople(app, { ids: (hooks.data ?? []).map((h) => h.createdBy) })
  const create = useAction<{ url: string; hook: HookRow }>(app, 'createHook')
  const revoke = useAction(app, 'revokeHook')
  const [name, setName] = useState('')
  const [made, setMade] = useState<{ url: string; name: string } | null>(null)
  useEffect(() => {
    if (!open) setMade(null)
  }, [open])
  const fail = (err: unknown) => notify({ message: errorText(err, t), tone: 'danger' })
  const connect = () =>
    void create.run({ channel: channel.id, name }).then((r) => {
      if (r) setMade({ url: r.url, name: r.hook.name })
      setName('')
      void hooks.refresh()
    }, fail)
  const items = hooks.data ?? []
  const manage = channel.canConnectHook
  return (
    <Section title={t('integrations')} description={t('integrationsText')} actions={<Button variant="ghost" onPress={() => navigate('/webhooks')}>{t('webhooksAll')}</Button>}>
      <Stack>
        {made && <HookAddress {...made} onDone={() => setMade(null)} />}
        {manage && (
          <Stack direction="horizontal" align="end">
            <TextField label={t('integrationName')} value={name} onChange={setName} />
            <Button disabled={!name.trim()} loading={create.loading} onPress={connect}>
              {t('connect')}
            </Button>
          </Stack>
        )}
        {items.length ? (
          <List>
            {items.map((h) => (
              <ListItem
                key={h.id}
                icon="grid"
                title={h.name}
                subtitle={personName(h.createdBy) || '…'}
                meta={h.lastUsedAt ? t('lastUsed', { when: new Date(h.lastUsedAt).toLocaleDateString(locale) }) : t('neverUsed')}
                {...(manage
                  ? {
                      menu: [{ id: 'revoke', label: t('disconnect'), icon: 'trash', tone: 'danger' as const }],
                      onMenuSelect: () => void revoke.run({ channel: channel.id, id: h.id }).then(() => void hooks.refresh(), fail),
                    }
                  : {})}
              />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t('noIntegrations')}</Text>
        )}
      </Stack>
    </Section>
  )
}
