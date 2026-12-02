import { useState } from 'react'
import { usePeople, useTeams } from '@openbase/app-sdk/react'
import { Button, Dialog, List, ListItem, Section, Select, Stack, Text, TextField, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, type Strings } from '../i18n'
import { DATABASE_LEVELS, emailsOf, grantsOf, SHARE_LEVELS, withLevel, type ShareLevel, type ShareLists } from './share-levels'

type Props<T extends ShareLists> = {
  t: Strings
  draft: T
  onChange: (next: T) => void
  database: boolean
  me: string | null
  inviting: boolean
  onInvite: (emails: string[], level: ShareLevel) => void
}

const MATCHES = 5

export function levelName(t: Strings, level: ShareLevel): string {
  return level === 'content' ? t.level_content : level === 'create' ? t.level_create : t[`everyone_${level}`]
}

export function levelHint(t: Strings, level: ShareLevel): string {
  return t[`level_${level}_hint`]
}

export function SharePeople<T extends ShareLists>({ t, draft, onChange, database, me, inviting, onInvite }: Props<T>) {
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState<ShareLevel>('edit')
  const levels = SHARE_LEVELS.filter((l) => database || !DATABASE_LEVELS.includes(l))
  const typed = query.trim()
  const emails = typed ? emailsOf(typed) : null
  const searching = typed.length > 0 && !emails
  const foundPeople = usePeople(app, searching ? { query: typed, limit: MATCHES } : { ids: [] })
  const foundTeams = useTeams(app, searching ? { query: typed, limit: MATCHES } : { ids: [] })
  const grants = grantsOf(draft)
  const names = usePeople(app, { ids: grants.filter((g) => !g.team).map((g) => g.id) })
  const teams = useTeams(app, { ids: grants.filter((g) => g.team).map((g) => g.id) })
  const add = (id: string, team: boolean) => {
    onChange(withLevel(draft, id, team, level))
    setQuery('')
  }
  const menu = (current: ShareLevel): MenuEntry[] => [
    ...levels.map((l) => ({ id: l, label: levelName(t, l), checked: l === current })),
    { type: 'separator' as const },
    { id: 'remove', label: t.removeAccess, icon: 'trash' as const, tone: 'danger' as const },
  ]
  const matches = searching ? [...foundPeople.people.map((p) => ({ id: p.id, name: p.name, team: false })), ...foundTeams.teams.map((g) => ({ id: g.id, name: g.name, team: true }))] : []
  return (
    <Stack gap="sm">
      <Stack direction="horizontal" gap="xs">
        <TextField label={t.inviteBox} description={t.inviteBoxHint} value={query} onChange={setQuery} />
        <Select label={t.inviteLevel} value={level} options={levels.map((l) => ({ value: l, label: levelName(t, l), description: levelHint(t, l) }))} onChange={(next) => setLevel((levels as readonly string[]).includes(next) ? (next as ShareLevel) : 'view')} />
      </Stack>
      {emails ? (
        <Button icon="add" loading={inviting} onPress={() => {
          onInvite(emails, level)
          setQuery('')
        }}>
          {fill(t.inviteAs, { email: emails.join(', ') })}
        </Button>
      ) : null}
      {searching ? (
        matches.length ? (
          <List>
            {matches.map((m) => (
              <ListItem key={`${m.team ? 't' : 'p'}:${m.id}`} title={m.name} subtitle={m.team ? t.groupWord : undefined} {...(m.team ? { icon: 'users' as const } : { person: m.id })} onPress={() => add(m.id, m.team)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t.inviteNoMatch}</Text>
        )
      ) : null}
      {grants.length ? (
        <Section title={t.peopleWithAccess}>
          <List>
            {grants.map((g) => {
              const name = g.team ? teams.name(g.id) : names.name(g.id)
              return (
                <ListItem
                  key={`${g.team ? 't' : 'p'}:${g.id}`}
                  title={g.id === me && !g.team ? fill(t.youWord, { name }) : name}
                  subtitle={g.team ? `${t.groupWord} · ${levelName(t, g.level)}` : levelName(t, g.level)}
                  {...(g.team ? { icon: 'users' as const } : { person: g.id })}
                  menu={menu(g.level)}
                  onMenuSelect={(id) => onChange(withLevel(draft, g.id, g.team, id === 'remove' ? null : (levels as readonly string[]).includes(id) ? (id as ShareLevel) : g.level))}
                />
              )
            })}
          </List>
        </Section>
      ) : null}
    </Stack>
  )
}

export function SharingHelp({ t, open, onClose, database }: { t: Strings; open: boolean; onClose: () => void; database: boolean }) {
  return (
    <Dialog open={open} title={t.sharingHelpTitle} onClose={onClose}>
      <Stack gap="sm">
        <Text>{t.sharingHelpPlaces}</Text>
        <Text>{t.sharingHelpLevels}</Text>
        <List>
          {SHARE_LEVELS.filter((l) => database || !DATABASE_LEVELS.includes(l)).map((l) => (
            <ListItem key={l} title={levelName(t, l)} subtitle={levelHint(t, l)} />
          ))}
        </List>
        <Text>{t.sharingHelpEveryone}</Text>
        <Text>{t.sharingHelpGuests}</Text>
        <Text>{t.sharingHelpLinks}</Text>
      </Stack>
    </Dialog>
  )
}
