import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { fill, useStrings } from './i18n'

type ConfluenceSpaces = {
  connections: { id: string; label: string; site: string }[]
  origins: { origin: string; status: string }[]
  spaces: { id: string; key: string; name: string }[]
}

export function ConfluenceImportDialog({ onClose, onStart }: { onClose: () => void; onStart: (account: string, space: string) => void }) {
  const t = useStrings()
  const [account, setAccount] = useState('')
  const [space, setSpace] = useState('')
  const found = useReadAction<ConfluenceSpaces>(app, 'confluenceSpaces', account ? { account } : {}, { collections: [] })
  const data = found.data
  const pending = data?.origins.filter((o) => o.status !== 'approved').map((o) => o.origin) ?? []
  return (
    <Dialog
      open
      title={t.importConfluence}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t.cancel}
          </Button>
          <Button variant="primary" disabled={!account || !space} onPress={() => onStart(account, space)}>
            {t.importConfluenceStart}
          </Button>
        </>
      }
    >
      <Stack>
        {data && data.connections.length === 0 ? <Banner tone="info">{t.confluenceNoConnection}</Banner> : null}
        {data && data.connections.length > 0 ? (
          <Select
            label={t.confluenceConnection}
            value={account}
            options={data.connections.map((c) => ({ value: c.id, label: `${c.label} (${c.site})` }))}
            onChange={(v) => {
              setAccount(v)
              setSpace('')
            }}
          />
        ) : null}
        {pending.length ? <Banner tone="warning">{fill(t.confluenceOriginsPending, { origins: pending.join(', ') })}</Banner> : null}
        {account && data && !pending.length ? (
          data.spaces.length ? (
            <Select label={t.confluenceSpace} value={space} options={data.spaces.map((s) => ({ value: s.key, label: `${s.name} (${s.key})` }))} onChange={setSpace} />
          ) : (
            <Text tone="muted">{found.loading ? t.notionReading : t.confluenceNoSpaces}</Text>
          )
        ) : null}
      </Stack>
    </Dialog>
  )
}
