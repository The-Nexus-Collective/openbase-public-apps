import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Link, Section, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Contribution } from '../../shared/statement'
import { Help } from '../help'
import { attempt, useT } from '../i18n'

type Entity = { ref: string; name: string; contributions: (Contribution & { id: string })[]; made: { year: number; count: number }[] }
type Data = { hr: boolean; own: { id: string; year: number; legalEntityName: string; link: string | null }[]; entities: Entity[] }

/** The yearly total compensation statement (C11): everyone opens theirs; HR sets employer contributions and makes the year's statements. */
export function StatementSections() {
  const { t } = useT()
  const data = useReadAction<Data>(app, 'statementData', {}, { collections: ['statements', 'statementSettings'] })
  const [editing, setEditing] = useState<Entity | null>(null)
  const [making, setMaking] = useState<Entity | null>(null)
  const d = data.data
  if (!d) return null
  return (
    <>
      {d.own.length ? (
        <Section title={t('myStatementsTitle')} description={t('myStatementsHint')}>
          <Stack gap="xs">
            {d.own.map((st) => (st.link ? <Link key={st.id} href={st.link}>{t('statementOf', { year: st.year, entity: st.legalEntityName })}</Link> : null))}
          </Stack>
        </Section>
      ) : null}
      {d.hr ? (
        <Section title={t('statementsTitle')} description={t('statementsHint')} actions={<Help terms={['statement']} />}>
          <Table
            columns={[
              { key: 'entity', label: t('legalEntity') },
              { key: 'contributions', label: t('employerContributions') },
              { key: 'made', label: t('statementsMade') },
            ]}
            rows={d.entities.map((e) => ({ id: e.ref, entity: e.name, contributions: e.contributions.map((c) => c.label).join(', ') || t('noContributions'), made: e.made.map((m) => `${m.year}: ${m.count}`).join(' · ') || '–' }))}
            onRowPress={(id) => setEditing(d.entities.find((e) => e.ref === id) ?? null)}
            rowMenu={[{ id: 'make', label: t('makeStatements'), icon: 'file-text' }]}
            onRowAction={({ rowId }) => setMaking(d.entities.find((e) => e.ref === rowId) ?? null)}
          />
        </Section>
      ) : null}
      <ContributionsDialog entity={editing} onClose={() => setEditing(null)} />
      <MakeDialog entity={making} onClose={() => setMaking(null)} />
    </>
  )
}

function ContributionsDialog({ entity, onClose }: { entity: Entity | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveContribution')
  const remove = useAction(app, 'deleteContribution')
  const [rows, setRows] = useState<{ id: string | null; label: string; kind: 'percent' | 'amount'; value: string }[]>([])
  useEffect(() => {
    setRows((entity?.contributions ?? []).map((c) => ({ id: c.id, label: c.label, kind: c.kind, value: String(c.value) })))
    // Filled when another legal entity is opened.
  }, [entity?.ref ?? null])
  if (!entity) return null
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x, n) => (n === i ? { ...x, ...patch } : x)))
  async function submit() {
    if (!entity) return
    const kept = rows.filter((r) => r.label.trim())
    const gone = entity.contributions.filter((c) => !kept.some((r) => r.id === c.id))
    const ok = await attempt(t, async () => {
      for (const c of gone) await remove.run({ contribution: c.id })
      for (const r of kept) await save.run({ contribution: r.id, legalEntity: entity.ref, label: r.label.trim(), kind: r.kind, value: Number(r.value.replace(',', '.')) })
    })
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      size="lg"
      title={t('contributionsOf', { name: entity.name })}
      description={t('contributionsHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" icon="add" onPress={() => setRows((r) => [...r, { id: null, label: '', kind: 'percent', value: '' }])}>{t('addContribution')}</Button>
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {rows.length ? null : <EmptyState icon="plus" title={t('noContributions')} description={t('noContributionsHint')} />}
          {rows.map((r, i) => (
            <Stack key={i} direction="horizontal" gap="sm" align="end">
              <TextField label={t('contributionLabel')} placeholder={t('contributionExample')} value={r.label} onChange={(v) => set(i, { label: v })} />
              <Select label={t('contributionKind')} value={r.kind} options={[{ value: 'percent', label: t('contributionPercent') }, { value: 'amount', label: t('contributionAmount') }]} onChange={(v) => set(i, { kind: v as 'percent' | 'amount' })} />
              <TextField label={t('value')} value={r.value} suffix={r.kind === 'percent' ? '%' : undefined} onChange={(v) => set(i, { value: v })} />
              <Button variant="secondary" icon="trash" onPress={() => setRows((all) => all.filter((_, n) => n !== i))}>{t('delete')}</Button>
            </Stack>
          ))}
        </Stack>
      </Form>
    </Dialog>
  )
}

function MakeDialog({ entity, onClose }: { entity: Entity | null; onClose: () => void }) {
  const { t } = useT()
  const make = useAction<{ made: number; skipped: number }>(app, 'makeStatements')
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [done, setDone] = useState<{ made: number; skipped: number } | null>(null)
  useEffect(() => setDone(null), [entity?.ref ?? null])
  if (!entity) return null
  async function submit() {
    if (!entity) return
    await attempt(t, async () => setDone(await make.run({ legalEntity: entity.ref, year: Number(year) })))
  }
  return (
    <Dialog
      open
      size="sm"
      title={t('makeStatementsFor', { name: entity.name })}
      description={t('makeStatementsHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('close')}</Button>
          {done ? null : <Button variant="primary" loading={make.loading} onPress={() => void submit()}>{t('makeStatements')}</Button>}
        </Stack>
      }
    >
      <Stack gap="md">
        <TextField label={t('year')} type="number" value={year} onChange={setYear} />
        {done ? <Text>{t('statementsDone', { made: done.made, skipped: done.skipped })}</Text> : null}
      </Stack>
    </Dialog>
  )
}
