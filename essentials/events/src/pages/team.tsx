import { useState } from 'react'
import type { RecordOf } from '@openbase/app-sdk'
import { useAction, usePeople } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Form, List, ListItem, PersonSelect, Section, SegmentedControl, Select, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app, { type eventTeams } from '../../openbase.app'
import { teamMemberLabel } from '../../shared/team'
import { useStrings } from '../i18n'

type Team = RecordOf<typeof eventTeams>
type Access = 'view' | 'manage'

export function TeamView({ event, team }: { event: string; team?: Team }) {
  const t = useStrings()
  const change = useAction(app, 'setEventAccess')
  const [external, setExternal] = useState(false)
  const [person, setPerson] = useState('')
  const [email, setEmail] = useState('')
  const [access, setAccess] = useState<Access>('view')
  const [failed, setFailed] = useState(false)
  const ids = [...(team?.managers ?? []), ...(team?.viewers ?? [])]
  const people = usePeople(app, { ids, limit: 200 })
  const options = [
    { value: 'view', label: t.team.view },
    { value: 'manage', label: t.team.manage },
  ]
  const save = async (target: { person: string } | { email: string }, role: Access | 'remove', reset = false) => {
    if (change.loading) return
    setFailed(false)
    try {
      await change.run({ event, ...target, access: role })
      if (reset) {
        setPerson('')
        setEmail('')
        setAccess('view')
      }
      void notify(t.team.saved)
    } catch {
      setFailed(true)
    }
  }
  const valid = external ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) : !!person
  return (
    <Stack gap="lg">
      <Section title={t.team.add}>
        <Card padding="lg">
          <Form
            onSubmit={() => {
              if (valid) void save(external ? { email: email.trim() } : { person }, access, true)
            }}
          >
            <Stack gap="md">
              <Text tone="muted">{t.team.hint}</Text>
              <SegmentedControl
                label={t.team.add}
                value={external ? 'email' : 'member'}
                options={[
                  { value: 'member', label: t.team.member },
                  { value: 'email', label: t.team.external },
                ]}
                onChange={(v) => setExternal(v === 'email')}
              />
              {external ? (
                <TextField type="email" label={t.guests.email} description={t.team.guestHint} value={email} onChange={setEmail} required />
              ) : (
                <PersonSelect app={app} label={t.team.member} value={person} onChange={setPerson} />
              )}
              <Select label={t.team.access} value={access} options={options} onChange={(v) => setAccess(v as Access)} />
              <Button variant="primary" type="submit" disabled={!valid} loading={change.loading}>
                {external ? t.team.invite : t.team.save}
              </Button>
            </Stack>
          </Form>
        </Card>
      </Section>
      {failed ? <Banner tone="danger">{t.team.failed}</Banner> : null}
      {ids.length ? (
        <Section title={t.team.title}>
          <List>
            {ids.map((id) => {
              const manager = team?.managers?.includes(id)
              return (
                <ListItem
                  key={id}
                  title={teamMemberLabel(people.byId.get(id), team?.invitationEmails?.[id], people.loading, t.team)}
                  subtitle={manager ? t.team.manage : t.team.view}
                  actions={
                    <Stack direction="horizontal" gap="sm" wrap>
                      <Button size="sm" variant="secondary" disabled={change.loading} onPress={() => void save({ person: id }, manager ? 'view' : 'manage')}>
                        {manager ? t.team.view : t.team.manage}
                      </Button>
                      <Button size="sm" variant="danger" disabled={change.loading} onPress={() => void save({ person: id }, 'remove')}>
                        {t.team.remove}
                      </Button>
                    </Stack>
                  }
                />
              )
            })}
          </List>
        </Section>
      ) : null}
    </Stack>
  )
}
