import { useEffect, useState } from 'react'
import { useAction, useClient, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Section, Select, Stack, Table, Text, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { CSV_TYPE, csvFileName, tableCsv } from '../../shared/table-csv'
import { attempt, useT } from '../i18n'

type CouncilRequest = {
  id: string
  requester: string
  question: string | null
  comparisonJob: string | null
  receivedOn: string
  state: 'atCouncil' | 'forwarded' | 'answered'
  answerText: string | null
  answeredOn: string | null
  mine: boolean
  member: boolean
  answerReady: boolean
}
type CouncilNotice = { id: string; kind: 'directive' | 'entgtranspg'; comparisonJob: string | null; receivedOn: string; answeredOn: string | null }
type Data = { council: CouncilRequest[]; councilNotices: CouncilNotice[]; jobs: { ref: string; name: string }[] }

const TONES = { atCouncil: 'info', forwarded: 'warning', answered: 'success' } as const

/**
 * Requests through the works council (§ 14 EntgTranspG): the person sees theirs; the works council's members pass them
 * on to HR without the name and pass the answer back. HR never sees this list.
 */
export function CouncilSection() {
  const { t } = useT()
  const data = useReadAction<Data>(app, 'requestList', {}, { collections: ['requests', 'councilRequests', 'councilNotices'] })
  const d = data.data
  if (!d?.council.length && !d?.councilNotices.length) return null
  const member = d.council.some((c) => c.member)
  const tones = Object.fromEntries(Object.entries(TONES).map(([k, tone]) => [t(`councilState_${k}` as Key), tone]))
  const jobName = (ref: string | null) => (ref ? (d.jobs.find((j) => j.ref === ref)?.name ?? '') : t('ownJobOfAsker'))
  return (
    <>
      {d.councilNotices.length ? (
        <Section title={t('councilNoticesTitle')} description={t('councilNoticesHint')}>
          <Table
            columns={[
              { key: 'received', label: t('receivedOn'), type: 'date', width: 'sm' },
              { key: 'job', label: t('comparisonJob') },
              { key: 'kind', label: t('requestUnder') },
              { key: 'state', label: t('state'), type: 'badge', tones: { [t('noticeOpen')]: 'info', [t('noticeAnswered')]: 'success' } },
            ]}
            rows={d.councilNotices.map((n) => ({ id: n.id, received: n.receivedOn, job: jobName(n.comparisonJob), kind: t(`requestKind_${n.kind}` as Key), state: n.answeredOn ? t('noticeAnswered') : t('noticeOpen') }))}
          />
        </Section>
      ) : null}
      {d.council.length ? <CouncilList data={d} member={member} tones={tones} /> : null}
    </>
  )
}

function CouncilList({ data: d, member, tones }: { data: Data; member: boolean; tones: Record<string, 'info' | 'warning' | 'success'> }) {
  const { t } = useT()
  const [open, setOpen] = useState<CouncilRequest | null>(null)
  const { name } = usePeople(app, { ids: d.council.map((c) => c.requester) })
  return (
    <Section title={t('councilRequestsTitle')} description={t(member ? 'councilRequestsHintMember' : 'councilRequestsHint')}>
      <Table
        columns={[
          { key: 'person', label: t('person') },
          { key: 'received', label: t('receivedOn'), type: 'date' },
          { key: 'state', label: t('state'), type: 'badge', tones },
        ]}
        rows={d.council.map((c) => ({ id: c.id, person: name(c.requester), received: c.receivedOn, state: t(`councilState_${c.state}` as Key) }))}
        onRowPress={(id) => setOpen(d.council.find((c) => c.id === id) ?? null)}
      />
      <CouncilDialog request={open} name={open ? name(open.requester) : ''} jobs={d.jobs} onClose={() => setOpen(null)} />
    </Section>
  )
}

function CouncilDialog({ request, name, jobs, onClose }: { request: CouncilRequest | null; name: string; jobs: Data['jobs']; onClose: () => void }) {
  const { t, date } = useT()
  const forward = useAction(app, 'forwardCouncilRequest')
  const passOn = useAction(app, 'passOnCouncilAnswer')
  const [sex, setSex] = useState('')
  const [job, setJob] = useState('')
  useEffect(() => {
    setSex('')
    setJob(request?.comparisonJob ?? '')
    // Filled when another request is opened.
  }, [request?.id ?? null])
  if (!request) return null
  const c = request
  const canForward = c.member && c.state === 'atCouncil'
  const canPassOn = c.member && c.answerReady
  return (
    <Dialog
      open
      size="md"
      title={t('councilRequestOf', { name })}
      description={t('councilReceived', { date: date(c.receivedOn) })}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('close')}</Button>
          {canForward ? (
            <Button variant="primary" loading={forward.loading} disabled={!sex || !job} onPress={() => void attempt(t, () => forward.run({ councilRequest: c.id, askerSex: sex as 'female' | 'male' | 'diverse', comparisonJob: job })).then((ok) => ok && onClose())}>
              {t('forwardToHr')}
            </Button>
          ) : null}
          {canPassOn ? <Button variant="primary" loading={passOn.loading} onPress={() => void attempt(t, () => passOn.run({ councilRequest: c.id })).then((ok) => ok && onClose())}>{t('passOnAnswer')}</Button> : null}
        </Stack>
      }
    >
      <Stack gap="md">
        {c.question ? <Text>{c.question}</Text> : null}
        {canForward ? (
          <>
            <Text tone="muted" size="sm">{t('forwardHint')}</Text>
            <Select label={t('askerSex')} value={sex} placeholder={t('choose')} options={(['female', 'male', 'diverse'] as const).map((s) => ({ value: s, label: t(`sex_${s}` as Key) }))} onChange={setSex} />
            <Select label={t('comparisonJob')} value={job} placeholder={t('choose')} options={jobs.map((j) => ({ value: j.ref, label: j.name }))} onChange={setJob} />
          </>
        ) : c.state === 'answered' && c.answerText ? (
          <Stack gap="sm">
            {c.answeredOn ? <Text tone="muted" size="sm">{t('answeredOn', { date: date(c.answeredOn) })}</Text> : null}
            {c.answerText.split(/\n\n+/).map((para, i) => <Text key={i}>{para}</Text>)}
          </Stack>
        ) : (
          <Text tone="muted">{t(canPassOn ? 'councilAnswerReady' : c.state === 'forwarded' ? 'councilWaitingHr' : 'councilWaitingCouncil')}</Text>
        )}
      </Stack>
    </Dialog>
  )
}

type Row = { job: string; sex: string | null; base: number; components: Record<string, number>; oneTime: number; total: number }
type PayList = { currency: string; kinds: string[]; rows: Row[] }

/** The pay list for the works council's committee (§ 13 EntgTranspG): HR picks a legal entity, sees the list and exports it. */
export function PayListSection({ entities }: { entities: { ref: string; name: string }[] }) {
  const { t, locale } = useT()
  const client = useClient(app)
  const [entity, setEntity] = useState(entities[0]?.ref ?? '')
  const list = useReadAction<PayList>(app, 'payList', { legalEntity: entity }, { collections: [] })
  const d = list.data
  const money = (c: number) => (d ? new Intl.NumberFormat(locale, { style: 'currency', currency: d.currency }).format(c / 100) : '')
  const kindLabel = (k: string) => t(k === 'other' ? 'kindOtherPay' : (`kind_${k}` as Key))
  const sexLabel = (s: string | null) => (s ? t(`sex_${s}` as Key) : t('sexUnknown'))
  const columns = [
    { header: t('job'), value: (r: Row) => r.job },
    { header: t('sex'), value: (r: Row) => sexLabel(r.sex) },
    { header: t('stmtBase'), value: (r: Row) => r.base / 100 },
    ...(d?.kinds ?? []).map((k) => ({ header: kindLabel(k), value: (r: Row) => (r.components[k] ?? 0) / 100 })),
    { header: t('payListOnce'), value: (r: Row) => r.oneTime / 100 },
    { header: t('payListTotal'), value: (r: Row) => r.total / 100 },
  ]
  async function exportCsv() {
    if (!d) return
    const target = await saveFileDialog({ name: csvFileName(t('payListTitle'), entities.find((e) => e.ref === entity)?.name) })
    if (!target) return
    await attempt(t, async () => {
      await client.files.save(new Blob([tableCsv(columns, d.rows, locale)], { type: CSV_TYPE }), target)
      void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
    })
  }
  return (
    <Section
      title={t('payListTitle')}
      description={t('payListHint')}
      actions={<Button variant="secondary" icon="download" disabled={!d?.rows.length} onPress={() => void exportCsv()}>{t('export')}</Button>}
    >
      {entities.length > 1 ? <Select label={t('legalEntity')} value={entity} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={setEntity} /> : null}
      {d?.rows.length ? (
        <Table
          columns={[
            { key: 'job', label: t('job') },
            { key: 'sex', label: t('sex') },
            { key: 'base', label: t('stmtBase'), type: 'number' },
            ...d.kinds.map((k) => ({ key: `k_${k}`, label: kindLabel(k), type: 'number' as const })),
            { key: 'once', label: t('payListOnce'), type: 'number' },
            { key: 'total', label: t('payListTotal'), type: 'number' },
          ]}
          rows={d.rows.map((r, i) => ({ id: String(i), job: r.job, sex: sexLabel(r.sex), base: money(r.base), ...Object.fromEntries(d.kinds.map((k) => [`k_${k}`, money(r.components[k] ?? 0)])), once: money(r.oneTime), total: money(r.total) }))}
        />
      ) : (
        <EmptyState icon="table" title={t('payListEmptyTitle')} description={t('payListEmptyHint')} />
      )}
    </Section>
  )
}
