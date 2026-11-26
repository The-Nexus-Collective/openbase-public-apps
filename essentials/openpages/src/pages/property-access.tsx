import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, PeopleField, Select, Stack, TeamField, Text } from '@openbase/app-sdk/ui'
import type { FieldAccessLevel } from '@openbase/app-sdk'
import app, { type DatabaseProperty } from '../../openbase.app'
import type { AccessException, PropertyAccess } from '../../shared/property-access'
import { fill, useStrings } from '../i18n'

type Lists = { people: string[]; teams: string[] }
type Draft = { default: FieldAccessLevel; write: Lists; read: Lists; none: Lists; byProperty: Record<string, FieldAccessLevel | ''> }

const LEVELS = ['write', 'read', 'none'] as const satisfies readonly FieldAccessLevel[]

/** Properties that keep values in their rows, the only ones with access of their own. */
export const ACCESS_TYPES: readonly string[] = ['text', 'number', 'date', 'select', 'multi', 'checkbox', 'url', 'person', 'relation', 'email', 'phone', 'status']

function draftOf(access: PropertyAccess | undefined): Draft {
  const empty = (): Lists => ({ people: [], teams: [] })
  const d: Draft = { default: access?.default ?? 'write', write: empty(), read: empty(), none: empty(), byProperty: {} }
  for (const e of access?.except ?? []) {
    if ('person' in e) d[e.level].people.push(e.person)
    else if ('team' in e) d[e.level].teams.push(e.team)
    else d.byProperty[e.property] = e.level
  }
  return d
}

function accessOf(d: Draft): PropertyAccess | null {
  const except: AccessException[] = [
    ...LEVELS.flatMap((level) => [...d[level].people.map((person) => ({ person, level })), ...d[level].teams.map((team) => ({ team, level }))]),
    ...Object.entries(d.byProperty).flatMap(([property, level]) => (level ? [{ property, level }] : [])),
  ]
  return d.default === 'write' && !except.length ? null : { default: d.default, except }
}

export function PropertyAccessDialog({ database, property, properties, access, onClose, onSaved }: { database: string; property: DatabaseProperty; properties: DatabaseProperty[]; access: PropertyAccess | undefined; onClose: () => void; onSaved: () => void }) {
  const t = useStrings()
  const save = useAction(app, 'setPropertyAccess')
  const [draft, setDraft] = useState<Draft>(() => draftOf(access))
  const [error, setError] = useState<string | null>(null)
  const levelOptions = [
    { value: 'write', label: t.accessInherit },
    { value: 'read', label: t.accessCanView },
    { value: 'none', label: t.accessNoAccess },
  ]
  const owners = property.type === 'relation' ? [] : properties.filter((p) => p.type === 'person')
  const setList = (level: (typeof LEVELS)[number], key: keyof Lists, value: string[]) => setDraft({ ...draft, [level]: { ...draft[level], [key]: value } })
  const submit = async () => {
    try {
      await save.run({ database, property: property.id, access: accessOf(draft) })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <Dialog
      open
      title={fill(t.propertyAccessOf, { name: property.name })}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button variant="primary" loading={save.loading} onPress={() => void submit()}>
            {t.save}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Text tone="muted">{t.propertyAccessHint}</Text>
        <Select label={t.accessDefault} value={draft.default} options={levelOptions} onChange={(v) => setDraft({ ...draft, default: v as FieldAccessLevel })} />
        <PeopleField label={t.accessPeopleWrite} value={draft.write.people} onChange={(v) => setList('write', 'people', v)} />
        <TeamField label={t.accessTeamsWrite} value={draft.write.teams} onChange={(v) => setList('write', 'teams', v)} />
        <PeopleField label={t.accessPeopleRead} value={draft.read.people} onChange={(v) => setList('read', 'people', v)} />
        <TeamField label={t.accessTeamsRead} value={draft.read.teams} onChange={(v) => setList('read', 'teams', v)} />
        <PeopleField label={t.accessPeopleNone} value={draft.none.people} onChange={(v) => setList('none', 'people', v)} />
        <TeamField label={t.accessTeamsNone} value={draft.none.teams} onChange={(v) => setList('none', 'teams', v)} />
        {owners.map((p) => (
          <Select
            key={p.id}
            label={fill(t.accessByProperty, { name: p.name })}
            value={draft.byProperty[p.id] ?? ''}
            options={[{ value: '', label: t.accessNoException }, { value: 'write', label: t.accessCanEdit }, { value: 'read', label: t.accessCanView }, { value: 'none', label: t.accessNoAccess }]}
            onChange={(v) => setDraft({ ...draft, byProperty: { ...draft.byProperty, [p.id]: v as FieldAccessLevel | '' } })}
          />
        ))}
        {error ? <Text tone="danger">{error}</Text> : null}
      </Stack>
    </Dialog>
  )
}
