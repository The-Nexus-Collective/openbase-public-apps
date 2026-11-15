import { useEffect, useState } from 'react'
import { useAction, useMe, usePeople } from '@openbase/app-sdk/react'
import { Button, Dialog, List, ListItem, notify, PeopleField, Section, Stack, Switch, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ChannelDetail } from '../../shared/teams'
import { useT } from '../i18n'
import { errorText } from '../teams'

export function DetailsDialog({ channel, open, onClose }: { channel: ChannelDetail; open: boolean; onClose: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const { name } = usePeople(app, { ids: channel.members.map((m) => m.person) })
  const update = useAction(app, 'updateChannel')
  const add = useAction(app, 'addMembers')
  const member = useAction(app, 'removeMember')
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
              <Switch label={t('isPublic')} checked={form.public} disabled={!channel.admin || channel.archived} onChange={(v) => setForm({ ...form, public: v })} />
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
                        { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' as const },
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
      </Stack>
    </Dialog>
  )
}
