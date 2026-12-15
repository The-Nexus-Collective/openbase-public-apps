import { useState } from 'react'
import { Button, Dialog, notify, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import { fill, useStrings } from '../i18n'
import { PagePicker } from './page-picker'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>

export function MoveRowsDialog({ rows, database, run, onClose }: { rows: string[] | null; database: string; run: Run; onClose: () => void }) {
  const t = useStrings()
  const move = useCall<{ moved: string[] }>('moveRows')
  const [to, setTo] = useState('')
  const close = () => {
    setTo('')
    onClose()
  }
  const save = () => {
    if (!rows || !to) return
    void run(async () => {
      const done = await move.run({ rows, to })
      close()
      void notify(fill(t.rowsMoved, { n: done.moved.length }))
    })
  }
  return (
    <Dialog
      open={rows !== null}
      title={t.moveRowsTo}
      onClose={close}
      actions={
        <>
          <Button onPress={close}>{t.cancel}</Button>
          <Button variant="primary" loading={move.loading} disabled={!to} onPress={save}>
            {t.moveRows}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        {rows ? <PagePicker label={t.moveRowsPlace} value={to} kinds={['page', 'database', 'space']} except={[database]} onChange={setTo} /> : null}
        <Text tone="muted">{t.moveRowsHint}</Text>
      </Stack>
    </Dialog>
  )
}
