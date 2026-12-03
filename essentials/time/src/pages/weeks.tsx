import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { EXCEPTION_KINDS, type Exception } from '../../shared/states'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, useT } from '../i18n'
import { Table } from '../table'

const NOBODY = '00000000-0000-4000-8000-000000000000'
const kindText = (k: string) => `exception_${k.replace(/-/g, '_')}` as Key

/** The weeks of one's reports (HR: everyone's) with exceptions waiting for a decision in Time (T10). */
export function WeeksToDecide({ people }: { people: string[] | null }) {
  const { t, locale } = useT()
  const decide = useAction(app, 'decideWeek')
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const { items } = useCollection(app, 'weeks', {
    where: { ...(people === null ? {} : { person: { in: people.length ? people.slice(0, 50) : [NOBODY] } }), state: 'asked' },
    orderBy: { field: 'week', direction: 'asc' },
    limit: 200,
  })
  if (!items.length) return null
  const rows = items.map((w) => {
    const reasons = (Array.isArray(w.reasons) ? (w.reasons as Exception[]) : []).filter((r) => (EXCEPTION_KINDS as readonly string[]).includes(r.kind))
    return {
      id: w.id,
      person: w.person,
      week: formatDate(w.week, locale),
      exceptions: [...new Set(reasons.map((r) => t(kindText(r.kind))))].join(', '),
      where: w.approval ? t('inApprovals') : t('week_asked'),
    }
  })
  async function reject() {
    if (rejecting && (await attempt(t, () => decide.run({ week: rejecting, approve: false, note })))) {
      setRejecting(null)
      setNote('')
    }
  }
  return (
    <Stack gap="sm">
      <Text weight="medium">{t('weeksToDecide')}</Text>
      <Text tone="muted">{t('weeksHint')}</Text>
      <Table
        columns={[
          { key: 'person', label: t('person'), type: 'person' },
          { key: 'week', label: t('weekOf', { day: '' }).trim(), width: 'sm' },
          { key: 'exceptions', label: t('exceptions') },
          { key: 'where', label: t('state'), width: 'sm' },
        ]}
        rows={rows}
        rowActions={[
          { id: 'approve', label: t('approve'), icon: 'check' },
          { id: 'reject', label: t('reject'), icon: 'x', tone: 'danger' },
        ]}
        onRowAction={(detail) => {
          const w = items.find((x) => x.id === detail.rowId)
          if (!w || w.approval) return
          if (detail.actionId === 'approve') void attempt(t, () => decide.run({ week: w.id, approve: true }))
          if (detail.actionId === 'reject') setRejecting(w.id)
        }}
      />
      {rejecting && (
        <Dialog
          open
          title={t('reject')}
          onClose={() => setRejecting(null)}
          actions={
            <>
              <Button variant="secondary" onPress={() => setRejecting(null)}>
                {t('cancel')}
              </Button>
              <Button variant="danger" type="submit" loading={decide.loading} disabled={!note.trim()}>
                {t('reject')}
              </Button>
            </>
          }
        >
          <Form onSubmit={() => void reject()}>
            <TextField label={t('rejectReason')} multiline value={note} onChange={setNote} />
          </Form>
        </Dialog>
      )}
    </Stack>
  )
}
