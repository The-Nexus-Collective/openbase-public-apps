import { useMemo, useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, EmptyState, List, ListItem, Page, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { daysUntil, nextOccurrence, yearsOn } from '../../shared/occasions'
import { OCCASIONS_QUERY, PEOPLE_QUERY } from '../data'
import { fill, useFormat, useStrings } from '../i18n'
import { useWhen } from './library'
import { OccasionDialog } from './occasion-dialog'

export function OccasionsPage() {
  const t = useStrings()
  const fmt = useFormat()
  const when = useWhen()
  const { items: occasions, loading } = useCollection(app, 'occasions', OCCASIONS_QUERY)
  const { items: people } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const [editing, setEditing] = useState<string | null | undefined>(undefined)
  const navigate = useNavigate()
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people])
  const rows = useMemo(
    () =>
      occasions
        .map((o) => ({ o, on: nextOccurrence(o) }))
        .sort((a, b) => (a.on && b.on ? a.on.localeCompare(b.on) : a.on ? -1 : b.on ? 1 : b.o.date.localeCompare(a.o.date))),
    [occasions],
  )

  return (
    <Page title={t.titles.occasions} icon="calendar" actions={<Button variant="primary" icon="plus" label={t.occasions.add} onPress={() => setEditing(null)} />}>
      {!loading && !occasions.length ? (
        <EmptyState icon="calendar" title={t.occasions.empty} description={t.occasions.emptyText} />
      ) : (
        <List>
          {rows.map(({ o, on }) => {
            const years = on && o.yearly ? yearsOn(o, on) : null
            return (
              <ListItem
                key={o.id}
                title={o.title}
                subtitle={[t.occasions.kinds[o.kind], o.recipient ? names.get(o.recipient) : null, on ? fmt.day(on) : fmt.day(o.date), years ? fill(t.library.turns, { n: years }) : null].filter(Boolean).join(' · ')}
                meta={on ? when(daysUntil(on)) : undefined}
                icon="calendar"
                quiet={!on}
                onPress={() => setEditing(o.id)}
                menu={on ? [{ id: 'card', label: t.library.makeCard, icon: 'gift' }] : []}
                quickActions={on ? ['card'] : []}
                onMenuSelect={() => navigate(`/new/${o.id}`)}
              />
            )
          })}
        </List>
      )}
      <OccasionDialog open={editing !== undefined} editing={editing ?? null} onClose={() => setEditing(undefined)} />
    </Page>
  )
}
