import { useState } from 'react'
import { List, ListItem, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import type { FindKind } from '../../server/tree'
import { useStrings } from '../i18n'
import { useFoundPages, useNamedPages } from '../places'

export function PagePicker({ label, value, kinds, except = [], onChange }: { label: string; value: string; kinds: FindKind[]; except?: string[]; onChange: (id: string) => void }) {
  const t = useStrings()
  const [query, setQuery] = useState('')
  const found = useFoundPages(query, kinds).filter((n) => !except.includes(n.id))
  const chosen = useNamedPages(value ? [value] : [], kinds)[0] ?? null
  const icon = (kind: string) => (kind === 'database' ? 'sheet' : kind === 'space' ? 'folder' : 'document')
  return (
    <Stack gap="xs">
      <TextField label={label} value={query} onChange={setQuery} />
      {query.trim() ? (
        found.length ? (
          <List>
            {found.map((n) => (
              <ListItem key={n.id} icon={n.id === value ? 'check' : icon(n.kind)} title={n.title || t.untitled} onPress={() => onChange(n.id)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t.noMatches}</Text>
        )
      ) : chosen ? (
        <List>
          <ListItem icon="check" title={chosen.title || t.untitled} />
        </List>
      ) : null}
    </Stack>
  )
}
