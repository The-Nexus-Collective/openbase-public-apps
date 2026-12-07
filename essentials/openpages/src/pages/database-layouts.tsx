import { useEffect, useState } from 'react'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Banner, Button, Canvas, Card, Checkbox, Dialog, EmptyState, Form, Image, List, ListItem, notify, PeopleField, Properties, Property, RichText, Select, Stack, Stat, Text, TextField, UploadButton, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app, { CHART_KINDS, CHART_MEASURES, CHART_ORDERS, CHART_PALETTES, CHART_STEPS, FORM_ACCESS, FORM_AUDIENCES, type ChartSpec, type DatabaseProperty, type FormLook, type FormQuestion } from '../../openbase.app'
import { useCall } from '../call'
import type { FormResult, QueryViewResult } from '../../server/index'
import type { ChartCanvasProps, ChartMessage } from '../canvas/chart'
import { fill, useDate, type Strings } from '../i18n'
import { errorText, readableMarkdown } from '../shared'
import { shownQuestions } from '../../shared/forms'
import { chartPeople, chartView, useSaveChart } from './chart-props'
import { RelationProperty } from './database-view'

type Data = QueryViewResult
const GROUPABLE = ['select', 'status', 'multi', 'person', 'createdBy', 'editedBy', 'date', 'created', 'edited', 'checkbox', 'text', 'email', 'phone', 'place', 'url']
const MEASURABLE = ['number', 'formula', 'rollup']
const DATED = ['date', 'created', 'edited']
const ASKABLE = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'place', 'person', 'relation']
const CHOOSING = ['select', 'multi', 'status']

const HEIGHTS = { small: 260, medium: 380, large: 560 } as const

export function ChartLayout({ data, t, hex, writable, change, onOpenRow }: { data: Data; t: Strings; hex: Record<string, string>; writable: boolean; change: (patch: Record<string, unknown>) => void; onOpenRow?: (id: string) => void }) {
  const { locale } = useShellContext()
  const [shown, setShown] = useState<number | null>(null)
  const [naming, setNaming] = useState<{ xName: string; yName: string } | null>(null)
  const chart = data.chart
  const spec = data.view.chart
  const prop = spec?.groupBy ? data.properties.find((p) => p.id === spec.groupBy) : undefined
  const people = usePeople(app, { ids: chartPeople(chart) })
  const saveChart = useSaveChart(t)
  const { props, label, textOf, measure } = chartView(chart, spec, data.properties, hex, { t, locale, personName: people.name })
  const number = spec?.kind === 'number'
  const open = shown === null ? null : (chart?.groups ?? [])[shown]
  const titleOf = (id: string) => {
    const row = data.rows.find((r) => r.id === id)
    return row ? `${row.icon ? `${row.icon} ` : ''}${row.title || t.untitled}` : t.untitled
  }
  const set = (patch: Partial<ChartSpec>) => change({ chart: patch })
  const groupable = data.properties.filter((p) => GROUPABLE.includes(p.type))
  const measurable = data.properties.filter((p) => MEASURABLE.includes(p.type))
  return (
    <Stack>
      {writable && spec ? (
        <Stack direction="horizontal" wrap>
          <Select label={t.chartKind} value={spec.kind} options={CHART_KINDS.map((k) => ({ value: k, label: t[`chartKind_${k}`] }))} onChange={(kind) => set({ kind: kind as ChartSpec['kind'] })} />
          {number ? null : <Select label={t.groupBy} value={spec.groupBy ?? ''} options={[{ value: '', label: t.chartNone }, ...groupable.map((p) => ({ value: p.id, label: p.name }))]} onChange={(groupBy) => set({ groupBy: groupBy || null })} />}
          {prop && DATED.includes(prop.type) && !number ? <Select label={t.chartStep} value={spec.step} options={CHART_STEPS.map((s) => ({ value: s, label: t[`chartStep_${s}`] }))} onChange={(step) => set({ step: step as ChartSpec['step'] })} /> : null}
          {!number && spec.kind !== 'donut' && spec.groupBy ? <Select label={t.chartStackBy} value={spec.stackBy ?? ''} options={[{ value: '', label: t.chartNone }, ...groupable.filter((p) => p.id !== spec.groupBy).map((p) => ({ value: p.id, label: p.name }))]} onChange={(stackBy) => set({ stackBy: stackBy || null })} /> : null}
          <Select
            label={t.chartMeasure}
            value={spec.measure}
            options={CHART_MEASURES.filter((m) => m === 'count' || measurable.length).map((m) => ({ value: m, label: t[`chartMeasure_${m}`] }))}
            onChange={(m) => set(m === 'count' ? { measure: 'count' } : { measure: m as ChartSpec['measure'], of: spec.of ?? measurable[0]?.id ?? null })}
          />
          {spec.measure !== 'count' ? <Select label={t.chartOf} value={spec.of ?? undefined} options={measurable.map((p) => ({ value: p.id, label: p.name }))} onChange={(o) => set({ of: o })} /> : null}
          {number ? null : (
            <>
              <Select label={t.chartOrder} value={spec.order} options={CHART_ORDERS.map((o) => ({ value: o, label: t[`chartOrder_${o}`] }))} onChange={(order) => set({ order: order as ChartSpec['order'] })} />
              <Select label={t.chartPalette} value={spec.palette ?? 'auto'} options={CHART_PALETTES.map((c) => ({ value: c, label: c === 'auto' || c === 'colorful' ? t[`chartPalette_${c}`] : t[`color_${c}`] }))} onChange={(palette) => set({ palette: palette as ChartSpec['palette'] })} />
              <Checkbox label={t.chartByValue} checked={spec.byValue === true} onChange={(byValue) => set({ byValue })} />
              <Checkbox label={t.chartLabels} checked={spec.labels} onChange={(labels) => set({ labels })} />
              <Checkbox label={t.chartLegend} checked={spec.legend} onChange={(legend) => set({ legend })} />
              <Checkbox label={t.chartHideEmpty} checked={spec.hideEmpty} onChange={(hideEmpty) => set({ hideEmpty })} />
              <Checkbox label={t.chartOmitZero} checked={spec.omitZero === true} onChange={(omitZero) => set({ omitZero })} />
              <Checkbox label={t.chartCumulative} checked={spec.cumulative === true} onChange={(cumulative) => set({ cumulative })} />
              {spec.kind !== 'donut' ? <Checkbox label={t.chartGrid} checked={spec.grid !== false} onChange={(grid) => set({ grid })} /> : null}
              {spec.kind === 'line' ? <Checkbox label={t.chartSmooth} checked={spec.smooth === true} onChange={(smooth) => set({ smooth })} /> : null}
              {spec.kind === 'line' ? <Checkbox label={t.chartGradient} checked={spec.gradient === true} onChange={(gradient) => set({ gradient })} /> : null}
              <Select label={t.chartHeight} value={spec.height ?? 'medium'} options={(['small', 'medium', 'large'] as const).map((h) => ({ value: h, label: t[`chartHeight_${h}`] }))} onChange={(height) => set({ height: height as ChartSpec['height'] })} />
              {spec.kind !== 'donut' ? (
                <Button variant="ghost" onPress={() => setNaming({ xName: spec.xName ?? '', yName: spec.yName ?? '' })}>
                  {t.chartAxisNames}
                </Button>
              ) : null}
            </>
          )}
        </Stack>
      ) : null}
      {chart?.more && !number ? <Banner tone="warning">{t.chartMore}</Banner> : null}
      {number ? (
        <Stack direction="horizontal">
          <Stat label={measure} value={props.total} hint={`${t.chartNumberOf}: ${data.total}`} />
        </Stack>
      ) : (
        <Canvas<ChartCanvasProps, ChartMessage>
          entry="chart"
          height={HEIGHTS[spec?.height ?? 'medium']}
          label={`${data.view.name}: ${measure}`}
          props={props}
          onMessage={(m) => {
            if (m?.save) void saveChart(m.save, data.view.name).catch((err: unknown) => void notify(errorText(err, t)))
            else setShown(typeof m?.open === 'number' ? m.open : null)
          }}
        />
      )}
      <Dialog open={open !== null && open !== undefined} title={open ? `${label(open)} · ${textOf(open.value)}` : ''} onClose={() => setShown(null)} actions={<Button onPress={() => setShown(null)}>{t.close}</Button>}>
        {open ? (
          open.ids.length ? (
            <List>
              {open.ids.map((id) => (
                <ListItem key={id} icon="document" title={titleOf(id)} onPress={onOpenRow ? () => { setShown(null); onOpenRow(id) } : undefined} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t.noRows}</Text>
          )
        ) : null}
      </Dialog>
      <Dialog
        open={naming !== null}
        title={t.chartAxisNames}
        onClose={() => setNaming(null)}
        actions={
          <>
            <Button onPress={() => setNaming(null)}>{t.cancel}</Button>
            <Button variant="primary" onPress={() => { if (naming) set({ xName: naming.xName, yName: naming.yName }); setNaming(null) }}>
              {t.save}
            </Button>
          </>
        }
      >
        {naming ? (
          <Stack gap="sm">
            <TextField label={t.chartXName} value={naming.xName} onChange={(xName) => setNaming({ ...naming, xName })} />
            <TextField label={t.chartYName} value={naming.yName} onChange={(yName) => setNaming({ ...naming, yName })} />
          </Stack>
        ) : null}
      </Dialog>
    </Stack>
  )
}

export function FeedLayout({ data, t, size, onMore, onOpen, tags, act }: { data: Data; t: Strings; size: number; onMore: () => void; onOpen: (id: string) => void; tags: (row: Data['rows'][number]) => string[]; act?: (call: () => Promise<unknown>, done?: string) => Promise<unknown> }) {
  const date = useDate()
  const rows = data.rows.slice(0, size)
  const addComment = useCall('addComment')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const people = usePeople(app, { ids: [...new Set(rows.flatMap((r) => [data.posts[r.id]?.by, ...(data.posts[r.id]?.comments ?? []).map((c) => c.by)]).filter((b): b is string => !!b))] })
  const send = (row: string) => {
    const text = drafts[row]?.trim()
    if (!text || !act) return
    setDrafts({ ...drafts, [row]: '' })
    void act(() => addComment.run({ page: row, text }))
  }
  if (!data.rows.length) return <EmptyState icon="inbox" title={t.noRows} />
  return (
    <Stack>
      {rows.map((r) => {
        const post = data.posts[r.id]
        const labels = tags(r)
        return (
          <Card key={r.id} label={r.title}>
            <Stack gap="sm">
              {post ? (
                <Stack direction="horizontal" gap="sm" align="center">
                  {post.by ? <Avatar person={post.by} size="sm" /> : null}
                  <Text size="sm" weight="medium">
                    {post.by ? people.name(post.by) : t.someone}
                  </Text>
                  <Text size="sm" tone="muted">
                    {date(post.at)}
                  </Text>
                </Stack>
              ) : null}
              <Text weight="medium">{r.icon ? `${r.icon} ${r.title}` : r.title || t.untitled}</Text>
              {labels.length ? (
                <Text size="sm" tone="muted">
                  {labels.join(' · ')}
                </Text>
              ) : null}
              {post?.preview ? <RichText value={readableMarkdown(post.preview)} size="sm" /> : null}
              <Stack direction="horizontal">
                <Button variant="ghost" size="sm" icon="external" onPress={() => onOpen(r.id)}>
                  {t.feedReadMore}
                </Button>
              </Stack>
              {post?.comments?.length ? (
                <Stack gap="xs">
                  {(post.commentCount ?? 0) > post.comments.length ? (
                    <Button variant="ghost" size="sm" onPress={() => onOpen(r.id)}>
                      {fill(t.feedAllComments, { n: post.commentCount ?? 0 })}
                    </Button>
                  ) : null}
                  {post.comments.map((c) => (
                    <Stack key={c.id} direction="horizontal" gap="sm" align="start">
                      {c.by ? <Avatar person={c.by} size="sm" /> : null}
                      <Stack gap="none">
                        <Text size="sm" weight="medium">
                          {c.by ? people.name(c.by) : t.someone}
                        </Text>
                        <RichText value={readableMarkdown(c.text)} size="sm" />
                      </Stack>
                    </Stack>
                  ))}
                </Stack>
              ) : null}
              {act ? (
                <Form onSubmit={() => send(r.id)}>
                  <Stack direction="horizontal" gap="xs" align="end">
                    <Stack grow>
                      <TextField label={t.feedComment} value={drafts[r.id] ?? ''} placeholder={t.feedCommentPlaceholder} onChange={(text) => setDrafts({ ...drafts, [r.id]: text })} />
                    </Stack>
                    <Button variant="primary" size="sm" disabled={!drafts[r.id]?.trim()} onPress={() => send(r.id)}>
                      {t.feedSend}
                    </Button>
                  </Stack>
                </Form>
              ) : null}
            </Stack>
          </Card>
        )
      })}
      {data.rows.length > size ? (
        <Button onPress={onMore}>{t.feedMore}</Button>
      ) : null}
    </Stack>
  )
}

const formAddress = (id: string): string | null => {
  const base = typeof document === 'undefined' ? null : document.baseURI
  return base ? new URL(`f/${id}`, base).href : null
}

type Draft = { title: string; description: string; questions: FormQuestion[]; audience: (typeof FORM_AUDIENCES)[number]; open: boolean; look: FormLook; cover: FileRef | null; clearCover?: boolean }

export function FormEditor({ data, t, run }: { data: Data; t: Strings; run: (call: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const navigate = useNavigate()
  const form = data.form
  const setForm = useCall('setForm')
  const [draft, setDraft] = useState<Draft | null>(null)
  const publishing = useReadAction<{ membersPublish: boolean; admin: boolean }>(app, 'publishSettings', {}, { collections: ['settings'] }).data
  const anyone = !publishing || publishing.membersPublish || publishing.admin
  useEffect(() => setDraft(form ? { title: form.title, description: form.description, questions: form.questions, audience: form.audience, open: form.open, look: form.look ?? {}, cover: form.cover ?? null } : null), [form?.id, JSON.stringify(form)])
  if (!form || !draft) return null
  const nameOf = (q: FormQuestion) => (q.property === 'title' ? t.title : (data.properties.find((p) => p.id === q.property)?.name ?? q.name))
  const asked = new Set(draft.questions.map((q) => q.property))
  const addable: { value: string; label: string }[] = [...(asked.has('title') ? [] : [{ value: 'title', label: t.title }]), ...data.properties.filter((p) => ASKABLE.includes(p.type) && !asked.has(p.id)).map((p) => ({ value: p.id, label: p.name }))]
  const put = (i: number, patch: Partial<FormQuestion>) => setDraft({ ...draft, questions: draft.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) })
  const conditions = (i: number) =>
    draft.questions.slice(0, i).flatMap((q) => {
      const p = data.properties.find((x) => x.id === q.property)
      if (p?.type === 'checkbox') return [{ value: `${q.property}|true`, label: fill(t.questionWhenIs, { name: nameOf(q), value: t.yes }) }]
      return p && CHOOSING.includes(p.type) ? (p.options ?? []).map((o) => ({ value: `${q.property}|${o.id}`, label: fill(t.questionWhenIs, { name: nameOf(q), value: o.label }) })) : []
    })
  const move = (i: number, by: number) => {
    const qs = [...draft.questions]
    const [q] = qs.splice(i, 1)
    qs.splice(i + by, 0, q!)
    setDraft({ ...draft, questions: qs })
  }
  const add = (id: string) => {
    const p: DatabaseProperty | undefined = data.properties.find((x) => x.id === id)
    if (id !== 'title' && !p) return
    setDraft({ ...draft, questions: [...draft.questions, { property: id, name: p?.name ?? '', type: p?.type ?? 'text', required: false, description: '' }] })
  }
  const save = () =>
    run(
      () => setForm.run({ form: form.id, title: draft.title, description: draft.description, questions: draft.questions.map((q) => ({ property: q.property, required: q.required, description: q.description, ...(q.display ? { display: q.display } : {}), ...(q.long ? { long: true } : {}), ...(q.max ? { max: q.max } : {}), ...(q.when ? { when: q.when } : {}) })), audience: draft.audience, open: draft.open, look: draft.look, ...(draft.cover && draft.cover.id !== form.cover?.id ? { cover: draft.cover } : {}), ...(draft.clearCover && !draft.cover ? { clearCover: true } : {}) }),
      t.formSaved,
    )
  const address = formAddress(form.id)
  const look = (patch: FormLook) => setDraft({ ...draft, look: { ...draft.look, ...patch } })
  const asksEmail = draft.questions.some((q) => q.type === 'email')
  return (
    <Stack>
      <Text tone="muted">{fill(t.formHint, { title: data.database.title })}</Text>
      <TextField label={t.formTitle} value={draft.title} onChange={(title) => setDraft({ ...draft, title })} />
      <TextField label={t.formDescription} multiline value={draft.description} onChange={(description) => setDraft({ ...draft, description })} />
      <Text weight="medium">{t.formQuestions}</Text>
      {draft.questions.length ? null : <Text tone="muted">{t.formEmpty}</Text>}
      {draft.questions.map((q, i) => (
        <Card key={q.property}>
          <Stack gap="sm">
            <Stack direction="horizontal" align="center" justify="between">
              <Text weight="medium">{nameOf(q)}</Text>
              <Stack direction="horizontal" gap="xs">
                <Button variant="ghost" size="sm" icon="arrow-up" label={t.moveQuestionUp} disabled={i === 0} onPress={() => move(i, -1)} />
                <Button variant="ghost" size="sm" icon="arrow-down" label={t.moveQuestionDown} disabled={i === draft.questions.length - 1} onPress={() => move(i, 1)} />
                <Button variant="ghost" size="sm" icon="trash" label={fill(t.removeQuestion, { name: nameOf(q) })} onPress={() => setDraft({ ...draft, questions: draft.questions.filter((_, j) => j !== i) })} />
              </Stack>
            </Stack>
            <TextField label={t.questionDescription} value={q.description} onChange={(description) => put(i, { description })} />
            <Checkbox label={t.questionRequired} checked={q.required} onChange={(required) => put(i, { required })} />
            {CHOOSING.includes(q.type) ? <Select label={t.questionDisplay} value={q.display ?? 'dropdown'} options={[{ value: 'dropdown', label: t.questionDropdown }, { value: 'list', label: t.questionList }]} onChange={(display) => put(i, { display: display as FormQuestion['display'] })} /> : null}
            {q.type === 'text' && q.property !== 'title' ? <Checkbox label={t.questionLong} checked={q.long === true} onChange={(long) => put(i, { long })} /> : null}
            {q.type === 'multi' ? <TextField label={t.questionMax} type="number" value={q.max ? String(q.max) : ''} onChange={(v) => put(i, { max: Number(v) >= 1 ? Math.floor(Number(v)) : undefined })} /> : null}
            {conditions(i).length ? <Select label={t.questionWhen} value={q.when ? `${q.when.property}|${q.when.value}` : ''} options={[{ value: '', label: t.questionAlways }, ...conditions(i)]} onChange={(v) => put(i, { when: v ? { property: v.split('|')[0]!, value: v.split('|')[1]! } : undefined })} /> : null}
          </Stack>
        </Card>
      ))}
      {addable.length ? <Select label={t.addQuestion} placeholder={t.formChoose} value="" options={addable} onChange={add} /> : null}
      <Select label={t.formAudience} value={draft.audience} options={FORM_AUDIENCES.filter((a) => a !== 'anyone' || anyone || form.audience === 'anyone').map((a) => ({ value: a, label: t[`audience_${a}`] }))} onChange={(audience) => setDraft({ ...draft, audience: audience as Draft['audience'] })} />
      {anyone || form.audience === 'anyone' ? null : <Text tone="muted">{t.formAnyoneAdminsOnly}</Text>}
      <Checkbox label={t.formOpen} checked={draft.open} onChange={(open) => setDraft({ ...draft, open })} />
      <Text weight="medium">{t.formLook}</Text>
      <TextField label={t.formIcon} value={draft.look.icon ?? ''} onChange={(icon) => look({ icon })} />
      {draft.cover ? <Image file={draft.cover} alt={t.formCover} fit="cover" aspect="video" rounded /> : null}
      <Stack direction="horizontal" gap="xs">
        <UploadButton collection="forms" field="cover" accept={['image/png', 'image/jpeg', 'image/webp', 'image/gif']} icon="image" label={draft.cover ? t.formCoverChange : t.formCoverAdd} onUpload={(files) => files[0] && setDraft({ ...draft, cover: files[0], clearCover: false })} />
        {draft.cover ? <Button variant="ghost" icon="trash" onPress={() => setDraft({ ...draft, cover: null, clearCover: true })}>{t.formCoverRemove}</Button> : null}
      </Stack>
      <TextField label={t.formSubmitLabel} placeholder={t.formSubmit} value={draft.look.submitLabel ?? ''} onChange={(submitLabel) => look({ submitLabel })} />
      <TextField label={t.formDoneText} placeholder={t.formSent} multiline value={draft.look.doneText ?? ''} onChange={(doneText) => look({ doneText })} />
      <Checkbox label={t.formAnonymous} checked={draft.look.anonymous === true} onChange={(anonymous) => look({ anonymous })} />
      <Checkbox label={t.formCopy} checked={draft.look.copy === true} disabled={!asksEmail && draft.look.copy !== true} onChange={(copy) => look({ copy })} />
      <Text tone="muted" size="sm">{asksEmail ? t.formCopyHint : t.formCopyNeedsEmail}</Text>
      {!draft.look.copy && form.look?.copyIssue ? <Banner tone="warning">{form.look.copyIssue === 'mail_off' ? t.formCopyMailOff : t.formCopyNoSender}</Banner> : null}
      <Select label={t.formAccess} value={draft.look.access ?? 'none'} options={FORM_ACCESS.map((a) => ({ value: a, label: t[`formAccess_${a}`] }))} onChange={(access) => look({ access: access as FormLook['access'] })} />
      <Stack direction="horizontal" wrap>
        <Button variant="primary" loading={setForm.loading} onPress={() => void save()}>
          {t.save}
        </Button>
        <Button icon="external" onPress={() => navigate(`/f/${form.id}`)}>
          {t.openForm}
        </Button>
        {address ? (
          <Button icon="copy" copy={address}>
            {t.copyLink}
          </Button>
        ) : null}
      </Stack>
      {address ? <TextField label={t.formLink} value={address} onChange={() => {}} /> : null}
    </Stack>
  )
}

type Answer = string | boolean | string[]

export function FormFill({ id, t }: { id: string; t: Strings }) {
  const form = useReadAction<FormResult>(app, 'form', { form: id }, { collections: ['forms'] })
  const submit = useCall<{ id: string | null; sent: true }>('submitForm')
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [sent, setSent] = useState<'now' | 'later' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { locale } = useShellContext()
  const data = form.data
  if (form.error && !data) return <EmptyState icon="edit" title={t.formNotFound} />
  if (!data) return null
  if (sent) {
    return (
      <Stack>
        <Banner tone="success">{data.look?.doneText ?? (sent === 'now' ? t.formSent : t.formSentLater)}</Banner>
        {data.open ? (
          <Stack direction="horizontal">
            <Button onPress={() => setSent(null)}>{t.formAnswerAgain}</Button>
          </Stack>
        ) : null}
      </Stack>
    )
  }
  const put = (property: string, value: Answer) => setAnswers({ ...answers, [property]: value })
  const send = async () => {
    setError(null)
    const out: Record<string, unknown> = {}
    for (const q of shownQuestions(data.questions, answers)) {
      const v = answers[q.property]
      if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue
      out[q.property] = q.type === 'number' && typeof v === 'string' ? Number(v) : v
    }
    try {
      const made = await submit.run({ form: id, answers: out, language: locale })
      setAnswers({})
      setSent(made.id || data.writable ? 'now' : 'later')
    } catch (err) {
      setError(errorText(err, t))
    }
  }
  const field = (q: FormQuestion) => {
    const name = q.property === 'title' ? t.title : q.name
    const label = q.required ? `${name} *` : name
    const v = answers[q.property]
    const note = q.description ? (
      <Text size="sm" tone="muted">
        {q.description}
      </Text>
    ) : null
    if (q.type === 'checkbox') {
      return (
        <Stack key={q.property} gap="xs">
          <Checkbox label={label} checked={v === true} onChange={(c) => put(q.property, c)} />
          {note}
        </Stack>
      )
    }
    if (q.type === 'person') {
      return (
        <Stack key={q.property} gap="xs">
          <PeopleField label={label} value={Array.isArray(v) ? v : []} onChange={(ids) => put(q.property, ids)} />
          {note}
        </Stack>
      )
    }
    if (q.type === 'relation' && q.relation) {
      return (
        <Stack key={q.property} gap="xs">
          <Properties>
            <RelationProperty p={{ id: q.property, name: label, type: 'relation', slot: '', relation: q.relation }} value={Array.isArray(v) ? v : []} onChange={(ids) => put(q.property, ids)} />
          </Properties>
          {note}
        </Stack>
      )
    }
    if ((q.type === 'select' || q.type === 'status') && q.display === 'list') {
      return (
        <Stack key={q.property} gap="xs">
          <Text weight="medium">{label}</Text>
          {note}
          {(q.options ?? []).map((o) => (
            <Checkbox key={o.id} label={o.label} checked={v === o.id} onChange={(c) => put(q.property, c ? o.id : '')} />
          ))}
        </Stack>
      )
    }
    if (q.type === 'multi' && q.display === 'dropdown') {
      const picked = Array.isArray(v) ? v : []
      return (
        <Stack key={q.property} gap="xs">
          <Properties>
            <Property label={label} type="multi-select" options={(q.options ?? []).map((o) => ({ value: o.id, label: o.label }))} value={picked} onChange={(x) => put(q.property, (Array.isArray(x) ? x : [x]).slice(0, q.max ?? 50))} />
          </Properties>
          {note}
        </Stack>
      )
    }
    if (q.type === 'select' || q.type === 'status') {
      return (
        <Stack key={q.property} gap="xs">
          <Select label={label} placeholder={t.formChoose} value={typeof v === 'string' ? v : undefined} options={(q.options ?? []).map((o) => ({ value: o.id, label: o.label }))} onChange={(x) => put(q.property, x)} />
          {note}
        </Stack>
      )
    }
    if (q.type === 'multi') {
      const picked = Array.isArray(v) ? v : []
      return (
        <Stack key={q.property} gap="xs">
          <Text weight="medium">{label}</Text>
          {note}
          {(q.options ?? []).map((o) => (
            <Checkbox key={o.id} label={o.label} checked={picked.includes(o.id)} disabled={!picked.includes(o.id) && !!q.max && picked.length >= q.max} onChange={(c) => put(q.property, c ? [...picked, o.id] : picked.filter((x) => x !== o.id))} />
          ))}
        </Stack>
      )
    }
    const type = q.type === 'number' ? 'number' : q.type === 'date' ? 'date' : q.type === 'email' ? 'email' : q.type === 'url' ? 'url' : 'text'
    return <TextField key={q.property} label={name} type={type} multiline={q.long === true} required={q.required} description={q.description || undefined} value={typeof v === 'string' ? v : ''} onChange={(x) => put(q.property, x)} />
  }
  return (
    <Stack>
      {data.description ? <Text>{data.description}</Text> : null}
      {data.cover ? <Image file={data.cover} alt={data.title} fit="cover" aspect="video" rounded /> : null}
      {data.look?.icon ? <Text size="lg">{data.look.icon}</Text> : null}
      {data.look?.anonymous ? <Text tone="muted" size="sm">{t.formAnonymousNote}</Text> : null}
      {data.look?.copy ? <Text tone="muted" size="sm">{t.formCopyNote}</Text> : null}
      {data.open ? null : <Banner tone="warning">{t.formClosed}</Banner>}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Form onSubmit={() => void send()}>
        <Stack>
          {shownQuestions(data.questions, answers).map(field)}
          <Stack direction="horizontal">
            <Button variant="primary" loading={submit.loading} disabled={!data.open} onPress={() => void send()}>
              {data.look?.submitLabel ?? t.formSubmit}
            </Button>
          </Stack>
        </Stack>
      </Form>
    </Stack>
  )
}
