import { useState } from 'react'
import type { InputOf, RecordOf } from '@openbase/app-sdk'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, EmptyState, Grid, List, ListItem, Page, Section, Select, Stack, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app, { type recipients } from '../../openbase.app'
import { nextOccurrence } from '../../shared/occasions'
import { CARDS_QUERY, OCCASIONS_QUERY, PEOPLE_QUERY } from '../data'
import { useDraft } from '../draft'
import { useFormat, useStrings } from '../i18n'
import { LANGUAGE_OPTIONS } from '../options'
import { OccasionDialog } from './occasion-dialog'

type Person = RecordOf<typeof recipients>
type Patch = Partial<InputOf<typeof recipients>>
type Update = (id: string, patch: Patch) => Promise<unknown>

export function PersonPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const { items, loading, update } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const person = items.find((p) => p.id === params.id)
  if (!person) return <Page title={t.titles.person}>{loading ? null : <EmptyState icon="users" title={t.common.notFound} />}</Page>
  return <PersonEditor key={person.id} person={person} update={update as Update} />
}

function PersonEditor({ person, update }: { person: Person; update: Update }) {
  const t = useStrings()
  const fmt = useFormat()
  const navigate = useNavigate()
  const save = (patch: Patch) => {
    update(person.id, patch).catch(() => void notify(t.common.error))
  }
  const [name, setName] = useDraft(person.name, (v) => v.trim() && save({ name: v.trim() }))
  const [email, setEmail] = useDraft(person.emailAddress ?? '', (v) => save({ emailAddress: v.trim() }))
  const [relation, setRelation] = useDraft(person.relation ?? '', (v) => save({ relation: v }))
  const [address, setAddress] = useDraft(person.address ?? '', (v) => save({ address: v }))
  const [interests, setInterests] = useDraft(person.interests ?? '', (v) => save({ interests: v }))
  const [notes, setNotes] = useDraft(person.notes ?? '', (v) => save({ notes: v }))
  const { items: occasions } = useCollection(app, 'occasions', OCCASIONS_QUERY)
  const { items: cards } = useCollection(app, 'cards', CARDS_QUERY)
  const [occasion, setOccasion] = useState<string | null | undefined>(undefined)
  const theirs = occasions.filter((o) => o.recipient === person.id)
  const theirCards = cards.filter((c) => c.recipient === person.id)

  return (
    <Page title={person.name} icon="user" actions={<Button variant="primary" icon="plus" label={t.library.newCard} onPress={() => navigate(`/new/for/${person.id}`)} />}>
      <Stack gap="lg">
        <Grid columns={2} phoneColumns={1} gap="md">
          <TextField label={t.people.name} value={name} onChange={setName} />
          <TextField label={t.people.relation} value={relation} onChange={setRelation} />
          <TextField label={t.people.email} type="email" value={email} onChange={setEmail} />
          <Select label={t.people.language} value={person.language ?? 'de'} options={LANGUAGE_OPTIONS} onChange={(v) => save({ language: v as Person['language'] })} />
        </Grid>
        <TextField label={t.people.address} multiline value={address} onChange={setAddress} />
        <TextField label={t.people.interests} description={t.people.interestsHint} multiline value={interests} onChange={setInterests} />
        <TextField label={t.people.notes} multiline value={notes} onChange={setNotes} />
        <Section title={t.people.occasions} actions={<Button size="sm" variant="secondary" icon="plus" label={t.people.addOccasion} onPress={() => setOccasion(null)} />}>
          <List>
            {theirs.map((o) => {
              const on = nextOccurrence(o)
              return <ListItem key={o.id} title={o.title} subtitle={[t.occasions.kinds[o.kind], on ? fmt.day(on) : fmt.day(o.date)].filter(Boolean).join(' · ')} icon="calendar" onPress={() => setOccasion(o.id)} />
            })}
          </List>
        </Section>
        {theirCards.length ? (
          <Section title={t.people.cards}>
            <List>
              {theirCards.map((c) => (
                <ListItem key={c.id} title={c.title ?? t.titles.card} icon="gift" onPress={() => navigate(`/cards/${c.id}`)} />
              ))}
            </List>
          </Section>
        ) : null}
      </Stack>
      <OccasionDialog open={occasion !== undefined} editing={occasion ?? null} recipient={person.id} onClose={() => setOccasion(undefined)} />
    </Page>
  )
}
