import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Checkbox, Dialog, EmptyState, FileField, FileLink, Grid, Page, PersonSelect, Properties, Property, Section, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { DELIVERY, GRADED, GRADES, paragraphsOf, REFERENCE_TYPES, SATISFACTORY, TEMPLATES, TEXT_LANGUAGES, type Category } from '../../shared/references'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'
import { serial, type Queue } from '../serial'
import { STATE_TONE, type ReferenceView } from '../views'
import { SectionsBuilder } from './sections'

/**
 * The manager's input (O24, OPEN-268): grades with a note per category for a qualified reference, a grade below
 * satisfactory with its reason (Z2), the tasks and responsibilities, achievements and projects, and a free comment.
 * HR sees it next to the draft and takes from it. Never shown to the person.
 */
function ManagerInput({ r, hr, queue }: { r: ReferenceView; hr: boolean; queue: Queue }) {
  const { t } = useT()
  const save = useAction(app, 'saveAssessment')
  const a = r.assessment
  const [grades, setGrades] = useState<Partial<Record<Category, number | null>>>(a?.grades ?? {})
  const [notes, setNotes] = useState<Partial<Record<Category, string>>>(a?.notes ?? {})
  const [tasks, setTasks] = useState(a?.tasks ?? '')
  const [achievements, setAchievements] = useState(a?.achievements ?? '')
  const [comment, setComment] = useState(a?.comment ?? '')
  const shown = GRADED.filter((c) => c !== 'leadership' || r.leads)
  const below = (c: Category) => (grades[c] ?? 0) > SATISFACTORY && !notes[c]?.trim()
  return (
    <Section title={t('managerInput')} description={hr ? t('managerInputHintHr') : t('managerInputHint')} actions={<Help terms={['managerInput', 'grades']} />}>
      <Stack gap="sm">
        {r.type === 'qualified' && (
          <Table
            columns={[
              { key: 'category', label: t('category') },
              { key: 'grade', label: t('grade'), width: 'md', editor: { type: 'select', options: [{ value: '', label: t('noGrade') }, ...GRADES.map((g) => ({ value: String(g), label: t(`grade_${g}` as Key) }))] } },
              { key: 'note', label: t('note'), editor: { type: 'text' } },
            ]}
            rows={shown.map((c) => ({ id: c, category: below(c) ? `${t(`category_${c}` as Key)} · ${t('reasonNeeded')}` : t(`category_${c}` as Key), grade: grades[c] ? String(grades[c]) : '', note: notes[c] ?? '' }))}
            onCellChange={({ rowId, key, value }) => {
              const c = rowId as Category
              if (key === 'grade') setGrades({ ...grades, [c]: typeof value === 'string' && value ? Number(value) : null })
              if (key === 'note') setNotes({ ...notes, [c]: typeof value === 'string' ? value : '' })
            }}
          />
        )}
        <TextField label={t('managerTasks')} description={t('managerTasksHint')} multiline value={tasks} onChange={setTasks} />
        {r.type === 'qualified' && <TextField label={t('managerAchievements')} description={t('managerAchievementsHint')} multiline value={achievements} onChange={setAchievements} />}
        <TextField label={t('managerComment')} description={t('managerCommentHint')} multiline value={comment} onChange={setComment} />
        <Stack direction="horizontal" gap="sm">
          <Button variant="secondary" icon="save" loading={save.loading} onPress={() => void attempt(t, () => queue(() => save.run({ id: r.id, grades, notes, tasks, achievements, comment })))}>
            {t('save')}
          </Button>
        </Stack>
      </Stack>
    </Section>
  )
}

/** A one-line field that saves when it loses focus, not on every letter. */
function SavedField({ label, description, value, onSave }: { label: string; description?: string; value: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <Stack direction="horizontal" gap="xs" align="end">
      <TextField label={label} description={description} value={text} onChange={setText} />
      {text !== value && <Button variant="secondary" size="sm" icon="save" label={label} onPress={() => onSave(text)} />}
    </Stack>
  )
}

/** HR sets what the reference is (Z4, Z6, O23). */
function Setup({ r, queue }: { r: ReferenceView; queue: Queue }) {
  const { t, language } = useT()
  const update = useAction(app, 'updateReference')
  const line = useReadAction<{ items: { person: string; name: string; title: string | null }[] }>(app, 'signerChoices', { id: r.id }, { collections: [] })
  const run = (data: Record<string, unknown>) => void attempt(t, () => queue(() => update.run({ id: r.id, ...data })))
  const choices = (line.data?.items ?? []).filter((c) => c.person !== r.signer)
  return (
    <Section title={t('setupReference')} description={t('setupReferenceHint')} actions={<Help terms={['type', 'template', 'signer']} />}>
      <Stack gap="sm">
        <Stack direction="horizontal" gap="sm" wrap>
          <Select label={t('type')} value={r.type} options={REFERENCE_TYPES.map((x) => ({ value: x, label: t(`type_${x}` as Key) }))} onChange={(type) => run({ type })} />
          <Select label={t('template')} value={r.template} options={TEMPLATES.map((x) => ({ value: x, label: t(`template_${x}` as Key) }))} onChange={(template) => run({ template })} />
          <Select label={t('textLanguage')} value={r.language} options={TEXT_LANGUAGES.map((x) => ({ value: x, label: language(x) }))} onChange={(l) => run({ language: l })} />
        </Stack>
        <PersonSelect app={app} label={t('manager')} value={r.manager} onChange={(manager) => run({ manager: manager || null })} />
        <Stack direction="horizontal" gap="sm" align="end" wrap>
          <PersonSelect app={app} label={t('signer')} value={r.signer} onChange={(signer) => run({ signer: signer || null })} />
          <SavedField label={t('signerTitle')} value={r.signerTitle ?? ''} onSave={(signerTitle) => run({ signerTitle })} />
          <TextField label={t('due')} type="date" value={r.due ?? ''} onChange={(due) => run({ due: due || null })} />
        </Stack>
        {choices.length > 0 && (
          <Stack direction="horizontal" gap="sm" align="center" wrap>
            <Text tone="muted">{t('signerSuggested')}</Text>
            {choices.map((c) => (
              <Button key={c.person} variant="secondary" size="sm" onPress={() => run({ signer: c.person })}>
                {c.title ? t('signerChoice', { name: c.name, title: c.title }) : c.name}
              </Button>
            ))}
          </Stack>
        )}
        {r.kind === 'interim' && <SavedField label={t('why')} description={t('whyHint')} value={r.why ?? ''} onSave={(why) => run({ why })} />}
        <Checkbox label={t('leads')} checked={r.leads} onChange={(leads) => run({ leads })} />
      </Stack>
    </Section>
  )
}

export function ReferencePage({ params }: { params: Record<string, string> }) {
  const { t, date } = useT()
  const res = useReadAction<{ reference: ReferenceView; hr: boolean }>(app, 'getReference', { id: params.id }, { collections: ['references'] })
  const draft = useAction<{ text: string; missing: string[]; changes: string[]; interim: string | null }>(app, 'draftReference')
  const saveDraft = useAction<{ reviewed: boolean }>(app, 'saveDraft')
  const finalize = useAction(app, 'finalizeReference')
  const reopen = useAction(app, 'reopenReference')
  const print = useAction(app, 'printReference')
  const issue = useAction(app, 'issueReference')
  const cancel = useAction(app, 'cancelReference')
  const correct = useAction(app, 'correctReference')
  const r = res.data?.reference
  const hr = Boolean(res.data?.hr)
  const [text, setText] = useState('')
  const [hints, setHints] = useState<{ missing: string[]; changes: string[] } | null>(null)
  const [issuing, setIssuing] = useState<{ scan: FileRef | null; issuedOn: string; deliveredOn: string; delivery: string } | null>(null)
  const [cancelling, setCancelling] = useState('')
  // HR's changes to this reference go one after another, so a draft reads the picks HR just made (OPEN-293).
  const [queue] = useState(serial)
  useEffect(() => setText(r?.draft ?? ''), [r?.draft])
  if (!r) return <Page title={t('reference')} icon="document">{!res.loading && <EmptyState icon="lock" title={t('notFound')} />}</Page>
  const drafting = r.state === 'requested' || r.state === 'drafting'
  const drafter = r.draft !== null || r.assessment !== null || drafting
  const draftSection = (
    <Section title={t('draft')} description={t('draftHint')} actions={<Help terms={['tone']} />}>
      <Stack gap="sm">
        {hints && hints.missing.length > 0 && <Banner tone="warning">{t('missingGrades', { n: hints.missing.map((c) => t(`category_${c}` as Key)).join(', ') })}</Banner>}
        {hints && hints.changes.length > 0 && <Banner tone="info">{t('changedSinceInterim', { n: hints.changes.map((c) => t(`category_${c}` as Key)).join(', ') })}</Banner>}
        {r.draft && !r.reviewed && <Banner tone="warning">{t('notReviewed')}</Banner>}
        {!text && <Text tone="muted">{t('draftEmpty')}</Text>}
        <TextField label={t('text')} multiline value={text} onChange={setText} />
        <Stack direction="horizontal" gap="sm" wrap>
          <Button variant="secondary" icon="refresh" loading={draft.loading} onPress={() => void attempt(t, async () => { const out = await queue(() => draft.run({ id: r.id })); if (out) { setText(out.text); setHints(out) } })}>{t('draftFromModules')}</Button>
          {text !== (r.draft ?? '') && <Button variant="secondary" icon="save" onPress={() => void attempt(t, () => queue(() => saveDraft.run({ id: r.id, text })))}>{t('save')}</Button>}
          {hr && r.state === 'drafting' && <Button variant="primary" icon="check" disabled={text !== (r.draft ?? '') || !text.trim()} onPress={() => void attempt(t, () => queue(() => finalize.run({ id: r.id })))}>{t('finalize')}</Button>}
        </Stack>
      </Stack>
    </Section>
  )
  return (
    <Page title={r.name} subtitle={t(`kind_${r.kind}` as Key)} icon="document">
      <Stack gap="md">
        <Stack direction="horizontal" gap="sm" align="center">
          <Badge tone={STATE_TONE[r.state]}>{t(`state_${r.state}` as Key)}</Badge>
          {r.correctionOf && <Text tone="muted">{t('isCorrection')}</Text>}
          {r.suggested && <Text tone="muted">{t('suggestedHint')}</Text>}
        </Stack>
        <Properties>
          {r.values.start && <Property label={t('start')} value={date(r.values.start)} />}
          {r.values.end && <Property label={t('end')} value={date(r.values.end)} />}
          {r.values.jobTitle && <Property label={t('jobTitle')} value={r.values.jobTitle} />}
          {r.due && <Property label={t('due')} value={date(r.due)} />}
          {r.issuedOn && <Property label={t('issuedOn')} value={date(r.issuedOn)} />}
          {r.deliveredOn && <Property label={t('deliveredOn')} value={`${date(r.deliveredOn)} · ${t(`delivery_${r.delivery ?? 'handedOver'}` as Key)}`} />}
        </Properties>
        {r.state === 'cancelled' && r.reason && <Banner tone="info" title={t('state_cancelled')}>{r.reason}</Banner>}
        {hr && drafting && <Setup r={r} queue={queue} />}
        {drafting && drafter && hr && (
          <Grid columns={2} gap="md">
            <Stack gap="md">
              <Section title={t('buildTitle')} description={t('buildHint')} actions={<Help terms={['sections', 'modules']} />}>
                <SectionsBuilder r={r} queue={queue} />
              </Section>
              {draftSection}
            </Stack>
            <ManagerInput r={r} hr queue={queue} />
          </Grid>
        )}
        {drafting && drafter && !hr && (
          <Stack gap="md">
            <ManagerInput r={r} hr={false} queue={queue} />
            {draftSection}
          </Stack>
        )}
        {r.finalText && (
          <Section title={t('finalText')} description={t('finalTextHint')}>
            {/* As it prints (OPEN-293): its paragraphs, and in each its lines, such as one task per line. */}
            <Stack gap="sm">
              {paragraphsOf(r.finalText).map((lines, i) => (
                <Stack key={i} gap="none">
                  {lines.map((line, j) => (
                    <Text key={j}>{line}</Text>
                  ))}
                </Stack>
              ))}
            </Stack>
          </Section>
        )}
        {hr && r.state === 'final' && (
          <Stack gap="sm">
            <Stack direction="horizontal" gap="xs" align="center">
              <Text tone="muted">{t('paperOnly')}</Text>
              <Help terms={['paper']} />
            </Stack>
            <Stack direction="horizontal" gap="sm" wrap>
              <Button variant="secondary" onPress={() => void attempt(t, () => print.run({ id: r.id }))}>{t('print')}</Button>
              {r.pdf && <FileLink file={r.pdf} collection="references" record={r.id} field="pdf" />}
              <Button variant="primary" onPress={() => setIssuing({ scan: null, issuedOn: r.issuedOn ?? '', deliveredOn: '', delivery: 'handedOver' })}>{t('issue')}</Button>
              <Button variant="ghost" onPress={() => void attempt(t, () => reopen.run({ id: r.id }))}>{t('reopen')}</Button>
            </Stack>
          </Stack>
        )}
        {r.state === 'issued' && (
          <Stack gap="sm">
            {hr && <Text>{r.filed ? t('filed') : t('notFiled')}</Text>}
            {r.scan && hr && <FileLink file={r.scan} collection="references" record={r.id} field="scan" />}
            <Stack direction="horizontal" gap="xs" align="center">
              <Button variant="ghost" onPress={() => void attempt(t, () => correct.run({ id: r.id }))}>{t('askCorrection')}</Button>
              <Help terms={['correction']} />
            </Stack>
          </Stack>
        )}
        {hr && drafting && (
          <Stack direction="horizontal" gap="sm" align="end">
            <TextField label={t('cancelReason')} value={cancelling} onChange={setCancelling} />
            <Button variant="ghost" disabled={!cancelling.trim()} onPress={() => void attempt(t, () => cancel.run({ id: r.id, reason: cancelling }))}>{t('cancel')}</Button>
          </Stack>
        )}
        <Dialog
          open={issuing !== null}
          title={t('issue')}
          onClose={() => setIssuing(null)}
          actions={<Button variant="primary" disabled={!issuing?.scan} onPress={() => void attempt(t, async () => { if (issuing?.scan) await issue.run({ id: r.id, scan: issuing.scan, issuedOn: issuing.issuedOn, deliveredOn: issuing.deliveredOn, delivery: issuing.delivery }); setIssuing(null) })}>{t('issue')}</Button>}
        >
          {issuing && (
            <Stack gap="sm">
              <FileField label={t('scan')} collection="references" field="scan" accept={['application/pdf', 'image/png', 'image/jpeg']} onChange={(scan) => setIssuing({ ...issuing, scan: scan ?? null })} />
              <TextField label={t('issuedOn')} type="date" value={issuing.issuedOn} onChange={(issuedOn) => setIssuing({ ...issuing, issuedOn })} />
              <TextField label={t('deliveredOn')} type="date" value={issuing.deliveredOn} onChange={(deliveredOn) => setIssuing({ ...issuing, deliveredOn })} />
              <Select label={t('deliveryHow')} value={issuing.delivery} options={DELIVERY.map((x) => ({ value: x, label: t(`delivery_${x}` as Key) }))} onChange={(delivery) => setIssuing({ ...issuing, delivery })} />
            </Stack>
          )}
        </Dialog>
      </Stack>
    </Page>
  )
}
