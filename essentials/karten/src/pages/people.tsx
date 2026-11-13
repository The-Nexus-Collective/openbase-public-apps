import { useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, List, ListItem, Page, Stack, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { PEOPLE_QUERY } from '../data'
import { useStrings } from '../i18n'

export function PeoplePage() {
  const t = useStrings()
  const navigate = useNavigate()
  const { items: people, loading, insert } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')

  const add = async () => {
    try {
      const person = await insert({ name: name.trim() })
      setAdding(false)
      setName('')
      navigate(`/people/${person.id}`)
    } catch {
      void notify(t.common.error)
    }
  }

  return (
    <Page title={t.titles.people} icon="users" actions={<Button variant="primary" icon="plus" onPress={() => setAdding(true)}>{t.people.add}</Button>}>
      {!loading && !people.length ? (
        <EmptyState icon="users" title={t.people.empty} description={t.people.emptyText} />
      ) : (
        <List>
          {people.map((p) => (
            <ListItem key={p.id} title={p.name} subtitle={[p.relation, p.emailAddress, p.address?.split('\n').pop()].filter(Boolean).join(' · ')} avatar={{ name: p.name }} onPress={() => navigate(`/people/${p.id}`)} />
          ))}
        </List>
      )}
      <Dialog
        open={adding}
        title={t.people.add}
        size="sm"
        onClose={() => setAdding(false)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setAdding(false)}>{t.common.cancel}</Button>
            <Button variant="primary" disabled={!name.trim()} onPress={() => void add()}>{t.common.create}</Button>
          </>
        }
      >
        <Stack gap="md">
          <TextField label={t.people.name} value={name} autoFocus onChange={setName} />
        </Stack>
      </Dialog>
    </Page>
  )
}
