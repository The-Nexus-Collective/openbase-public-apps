import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Select, Stack, Text } from '@openbase/app-sdk/ui'
import app, { ROW_ACCESS_LEVELS, type DatabaseProperty, type RowAccessRule } from '../../openbase.app'
import { useStrings } from '../i18n'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<unknown>

const RULES_MAX = 3
const RULED = ['person', 'createdBy']

export function RowAccessDialog({ database, properties, rules, onClose, run }: { database: string; properties: DatabaseProperty[]; rules: RowAccessRule[]; onClose: () => void; run: Run }) {
  const t = useStrings()
  const save = useAction(app, 'setRowAccess')
  const [draft, setDraft] = useState<RowAccessRule[]>(rules)
  const people = properties.filter((p) => RULED.includes(p.type))
  const levels = ROW_ACCESS_LEVELS.map((l) => ({ value: l, label: { view: t.rowAccessView, comment: t.rowAccessComment, edit: t.rowAccessEdit, full: t.rowAccessFull }[l] }))
  const put = (i: number, patch: Partial<RowAccessRule>) => setDraft(draft.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const free = people.filter((p) => !draft.some((r) => r.property === p.id))
  return (
    <Dialog
      open
      title={t.rowAccess}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button
            variant="primary"
            loading={save.loading}
            onPress={() => {
              void run(() => save.run({ database, rules: draft }), t.rowAccessSaved).then(onClose)
            }}
          >
            {t.save}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Text tone="muted">{t.rowAccessHint}</Text>
        {!people.length ? <Text tone="muted">{t.rowAccessNoPeople}</Text> : null}
        {draft.map((r, i) => (
          <Stack key={i} direction="horizontal" gap="xs" align="end">
            <Stack grow>
              <Select label={t.rowAccessPeopleIn} value={r.property} options={people.filter((p) => p.id === r.property || !draft.some((x) => x.property === p.id)).map((p) => ({ value: p.id, label: p.name }))} onChange={(property) => put(i, { property })} />
            </Stack>
            <Select label={t.rowAccessLevel} value={r.level} options={levels} onChange={(level) => put(i, { level: level as RowAccessRule['level'] })} />
            <Button variant="ghost" icon="trash" label={t.automationRemove} onPress={() => setDraft(draft.filter((_, j) => j !== i))} />
          </Stack>
        ))}
        {free.length && draft.length < RULES_MAX ? (
          <Stack direction="horizontal">
            <Button variant="ghost" icon="add" onPress={() => setDraft([...draft, { property: free[0]!.id, level: 'edit' }])}>
              {t.rowAccessAdd}
            </Button>
          </Stack>
        ) : null}
      </Stack>
    </Dialog>
  )
}
