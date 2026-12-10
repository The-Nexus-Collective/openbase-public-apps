import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Page, Section, Select, Skeleton, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORY_BASES } from '../../shared/categories'
import { CRITERIA, SCORE_MAX, SCORE_MIN, type Criterion } from '../../shared/pay'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { levelLabel, type CategoryView, type EvaluationData, type Job, type Suggestions } from '../views'

type EvaluatedJob = EvaluationData['jobs'][number]

const POINTS = Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, (_, i) => String(i + SCORE_MIN))
const ALL = 'all'
const NONE = 'none'

/** The job evaluation on the four criteria of the Directive and the pay categories it leads to (C3). */
export function EvaluationPage() {
  const { t, date } = useT()
  const access = useAccess()
  const data = useReadAction<EvaluationData>(app, 'evaluationData', access.hr ? {} : null, { collections: ['evaluations', 'categories', 'settings'] })
  const remove = useAction(app, 'deleteCategory')
  const [job, setJob] = useState<EvaluatedJob | null>(null)
  const [category, setCategory] = useState<CategoryView | 'new' | null>(null)
  if (access.loading) return <Page title={t('evaluation')}><Skeleton lines={6} /></Page>
  if (!access.hr) return <Page title={t('evaluation')}><EmptyState icon="lock" title={t('forHrTitle')} description={t('forHrHint')} /></Page>
  const d = data.data
  const categoryName = new Map((d?.categories ?? []).map((c) => [c.id, c.name]))
  const entityName = new Map((d?.legalEntities ?? []).map((e) => [e.ref, e.name]))
  const criterion = (c: Criterion): Key => `criterion_${c}` as Key
  return (
    <Page title={t('evaluation')} width="wide">
      <Section title={t('evaluationTitle')} description={t('evaluationHint')} actions={<Help terms={['evaluation', 'weights']} />}>
        {!d ? (
          <Skeleton lines={6} />
        ) : !d.jobs.length ? (
          <EmptyState icon="briefcase" title={t('noJobsTitle')} description={t('noJobsHint')} />
        ) : (
          <Stack gap="sm">
            <Text tone="muted">{t('weightsNow', { weights: CRITERIA.map((c) => `${t(criterion(c))} ${d.weights[c]} %`).join(' · ') })}</Text>
            <Table
              columns={[
                { key: 'job', label: t('job') },
                { key: 'level', label: t('level') },
                ...CRITERIA.map((c) => ({ key: c, label: t(criterion(c)), type: 'number' as const, width: 'sm' as const })),
                { key: 'total', label: t('total'), type: 'number', width: 'sm' },
                { key: 'category', label: t('category') },
              ]}
              rows={d.jobs.map((j) => ({
                id: j.ref,
                job: j.name,
                level: levelLabel(j),
                ...Object.fromEntries(CRITERIA.map((c) => [c, j.evaluation?.scores ? String(j.evaluation.scores[c]) : ''])),
                total: typeof j.evaluation?.total === 'number' ? String(j.evaluation.total) : '',
                category: j.evaluation?.category ? (categoryName.get(j.evaluation.category) ?? '') : j.grade ? t('byGrade', { grade: j.grade }) : t('noCategory'),
              }))}
              onRowPress={(id) => setJob(d.jobs.find((j) => j.ref === id) ?? null)}
            />
          </Stack>
        )}
      </Section>
      <Section
        title={t('categoriesTitle')}
        description={t('categoriesHint')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Help terms={['category']} />
            {d?.jobs.length ? <Button icon="add" onPress={() => setCategory('new')}>{t('newCategory')}</Button> : null}
          </Stack>
        }
      >
        {d?.categories.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'entity', label: t('legalEntity') },
              { key: 'basis', label: t('restsOn') },
              { key: 'jobs', label: t('jobs'), type: 'number', width: 'sm' },
              { key: 'agreed', label: t('agreedWith') },
              { key: 'confirmed', label: t('confirmedOn'), width: 'sm' },
            ]}
            rows={d.categories.map((c) => ({
              id: c.id,
              name: c.name,
              entity: c.legalEntity ? (entityName.get(c.legalEntity) ?? '') : t('allLegalEntities'),
              basis: t(`basis_${c.basis}` as Key),
              jobs: String(c.jobs.length),
              agreed: c.agreedWith ? (c.agreedOn ? t('agreedOnDay', { who: c.agreedWith, date: date(c.agreedOn) }) : c.agreedWith) : t('notAgreed'),
              confirmed: c.confirmedOn ? date(c.confirmedOn) : '',
            }))}
            onRowPress={(id) => setCategory(d.categories.find((c) => c.id === id) ?? null)}
            rowMenu={[{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }]}
            onRowAction={({ rowId }) => void attempt(t, () => remove.run({ category: rowId }))}
          />
        ) : (
          <EmptyState icon="layers" title={t('noCategoriesTitle')} description={t('noCategoriesHint')} />
        )}
      </Section>
      {d ? <EvaluationDialog job={job} onClose={() => setJob(null)} /> : null}
      {d ? <CategoryDialog category={category} data={d} onClose={() => setCategory(null)} /> : null}
    </Page>
  )
}

function EvaluationDialog({ job, onClose }: { job: EvaluatedJob | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveEvaluation')
  const blank = { skills: '', effort: '', responsibility: '', conditions: '', note: '' }
  const [form, setForm] = useState(blank)
  useEffect(() => {
    const s = job?.evaluation?.scores
    setForm(s ? { skills: String(s.skills), effort: String(s.effort), responsibility: String(s.responsibility), conditions: String(s.conditions), note: job?.evaluation?.note ?? '' } : { ...blank, note: job?.evaluation?.note ?? '' })
    // Filled when another job is opened, not on every live update of the open one.
  }, [job?.ref ?? null])
  const ready = CRITERIA.every((c) => form[c])
  async function submit() {
    if (!job) return
    const scores = Object.fromEntries(CRITERIA.map((c) => [c, Number(form[c])]))
    if (await attempt(t, () => save.run({ job: job.ref, scores, note: form.note.trim() || null }))) onClose()
  }
  return (
    <Dialog
      open={job !== null}
      size="md"
      title={job?.name ?? ''}
      description={t('evaluateHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!ready} loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {CRITERIA.map((c) => (
            <Stack key={c} gap="xs">
              <Select label={t(`criterion_${c}` as Key)} value={form[c]} placeholder={t('choosePoints')} options={POINTS.map((p) => ({ value: p, label: p }))} onChange={(v) => setForm((f) => ({ ...f, [c]: v }))} />
              <Text tone="muted" size="sm">{t(`criterionHint_${c}` as Key)}</Text>
            </Stack>
          ))}
          <TextField label={t('whyThesePoints')} multiline value={form.note} onChange={(v) => setForm((f) => ({ ...f, note: v }))} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function CategoryDialog({ category, data, onClose }: { category: CategoryView | 'new' | null; data: EvaluationData; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveCategory')
  const suggestions = useReadAction<Suggestions>(app, 'suggestCategories', category === null ? null : {}, { collections: ['evaluations', 'settings'] })
  const existing = category && category !== 'new' ? category : null
  const empty = { name: '', entity: ALL, basis: 'evaluation', description: '', agreedWith: '', agreedOn: '', jobs: [] as string[], from: NONE }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    setForm(
      existing
        ? { name: existing.name, entity: existing.legalEntity ?? ALL, basis: existing.basis, description: existing.description ?? '', agreedWith: existing.agreedWith ?? '', agreedOn: existing.agreedOn ?? '', jobs: [...existing.jobs], from: NONE }
        : empty,
    )
    // Filled when another category is opened, not on every live update of the open one.
  }, [category === null ? null : (existing?.id ?? 'new')])
  const set = (k: 'name' | 'entity' | 'basis' | 'description' | 'agreedWith' | 'agreedOn') => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const groups = [
    ...(suggestions.data?.byScore ?? []).map((g, i) => ({ id: `score:${i}`, label: t('groupByScore', { from: g.from, to: g.to, n: g.jobs.length }), jobs: g.jobs.map((j) => j.job), basis: 'evaluation' })),
    ...(suggestions.data?.byGrade ?? []).map((g, i) => ({ id: `grade:${i}`, label: g.grade ? t('groupByGrade', { grade: g.grade, n: g.jobs.length }) : t('groupNoGrade', { n: g.jobs.length }), jobs: g.jobs.map((j) => j.job), basis: 'grade' })),
  ]
  function startFrom(id: string) {
    const g = groups.find((x) => x.id === id)
    setForm((f) => ({ ...f, from: id, ...(g ? { jobs: g.jobs, basis: g.basis } : {}) }))
  }
  const ready = Boolean(form.name.trim() && (!form.agreedOn || form.agreedWith.trim()))
  async function submit() {
    const ok = await attempt(t, () =>
      save.run({
        ...(existing ? { category: existing.id } : {}),
        name: form.name.trim(),
        legalEntity: form.entity === ALL ? null : form.entity,
        basis: form.basis,
        description: form.description.trim() || null,
        agreedWith: form.agreedWith.trim() || null,
        agreedOn: form.agreedOn || null,
        jobs: form.jobs,
      }),
    )
    if (ok) onClose()
  }
  const categoryName = new Map(data.categories.map((c) => [c.id, c.name]))
  const otherCategory = (j: Job & { evaluation: { category: string | null } | null }) => (j.evaluation?.category && j.evaluation.category !== existing?.id ? (categoryName.get(j.evaluation.category) ?? '') : '')
  return (
    <Dialog
      open={category !== null}
      size="lg"
      title={existing ? existing.name : t('newCategory')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!ready} loading={save.loading} onPress={() => void submit()}>{t('confirmCategory')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Text tone="muted">{t('categoryDialogHint')}</Text>
          <TextField label={t('name')} value={form.name} placeholder={t('categoryExample')} onChange={set('name')} required autoFocus />
          <Select label={t('legalEntity')} value={form.entity} options={[{ value: ALL, label: t('allLegalEntities') }, ...data.legalEntities.map((e) => ({ value: e.ref, label: e.name }))]} onChange={set('entity')} />
          <Select label={t('restsOn')} value={form.basis} options={CATEGORY_BASES.map((b) => ({ value: b, label: t(`basis_${b}` as Key) }))} onChange={set('basis')} />
          <TextField label={t('description')} multiline value={form.description} onChange={set('description')} />
          <TextField label={t('agreedWith')} description={t('agreedWithHint')} value={form.agreedWith} onChange={set('agreedWith')} />
          <TextField label={t('agreedOn')} type="date" value={form.agreedOn} onChange={set('agreedOn')} />
          {groups.length ? <Select label={t('startFrom')} value={form.from} options={[{ value: NONE, label: t('startFromNothing') }, ...groups.map((g) => ({ value: g.id, label: g.label }))]} onChange={startFrom} /> : null}
          <Table
            columns={[
              { key: 'job', label: t('job') },
              { key: 'total', label: t('total'), type: 'number', width: 'sm' },
              { key: 'grade', label: t('grade'), width: 'sm' },
              { key: 'now', label: t('inCategoryNow') },
            ]}
            rows={data.jobs.map((j) => ({ id: j.ref, job: j.name, total: typeof j.evaluation?.total === 'number' ? String(j.evaluation.total) : '', grade: j.grade ?? '', now: otherCategory(j) }))}
            selectable
            selected={form.jobs}
            onSelectionChange={(jobs) => setForm((f) => ({ ...f, jobs }))}
          />
        </Stack>
      </Form>
    </Dialog>
  )
}
