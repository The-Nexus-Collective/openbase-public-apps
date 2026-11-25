import { useEffect, useState } from 'react'
import { Button, Dialog, Select, Stack, Text } from '@openbase/app-sdk/ui'
import { useStrings } from '../i18n'

export type Source = { id: string; title: string; icon: string | null }

export const holderOf = (page: string, block: string) => `${page}:${block}`

export function placedLinked(data: unknown): string | null {
  const linked = (data as { linked?: unknown } | null)?.linked
  return typeof linked === 'string' && linked ? linked : null
}

export function LinkViewDialog({ open, sources, onClose, onPick }: { open: boolean; sources: Source[]; onClose: () => void; onPick: (source: Source) => void }) {
  const t = useStrings()
  const [chosen, setChosen] = useState('')
  useEffect(() => {
    if (open) setChosen('')
  }, [open])
  const picked = sources.find((s) => s.id === chosen)
  return (
    <Dialog
      open={open}
      title={t.linkedViewTitle}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button variant="primary" disabled={!picked} onPress={() => picked && onPick(picked)}>
            {t.chooseDataSource}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Text tone="muted">{t.chooseDataSourceHint}</Text>
        <Select label={t.dataSource} searchable value={chosen || undefined} options={sources.map((s) => ({ value: s.id, label: `${s.icon ? `${s.icon} ` : ''}${s.title || t.untitled}`, icon: 'sheet' }))} onChange={setChosen} />
      </Stack>
    </Dialog>
  )
}
