import { useEffect, useState } from 'react'
import { useAction, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, Section, Select, Stack, Switch, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ownRequests } from '../../shared/requests'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { CouncilSection, type CouncilData } from './council'
import { attempt, useT } from '../i18n'

type Request = {
  id: string
  employeeName: string | null
  kind: 'directive' | 'entgtranspg'
  channel: string
  question: string | null
  receivedOn: string
  dueOn: string
  state: 'open' | 'drafted' | 'answered' | 'withdrawn'
  answerText: string | null
  answeredOn: string | null
  late: boolean
  requester: string
  comparisonJob: string | null
  components: string[] | null
  followUpOf: string | null
  substituteJob: string | null
  substituteReason: string | null
  delayToldOn: string | null
  delayReason: string | null
}
type Notice = { id: string; legalEntity: string; year: number; sentOn: string; people: number }
type Job = { ref: string; name: string }
type Requests = CouncilData & { jobs: Job[]; componentKinds: string[]; councilRoutes: boolean; hr: boolean; today: string; requests: Request[]; notices: Notice[]; entities: { ref: string; name: string; country: string | null }[] }

/** A pay component kind in the reader's language. */
const kindName = (t: (k: Key) => string, k: string) => t(k === 'other' ? 'kindOtherPay' : (`kind_${k}` as Key))

/** What askPayInfo answers: the request made, or the works council's request when it went that way. */
type Sent = Omit<Request, 'late'> & { routed?: true }

const STATE_TONES = { open: 'info', drafted: 'warning', answered: 'success', withdrawn: 'neutral', late: 'danger' } as const

/**
 * Pay information requests (C14) on the Pay transparency page: everyone asks and reads their answers; HR sees every
 * request with its due day, drafts the answer, checks and sends it, and sends the yearly notice (Art. 7(3)).
 */
export function RequestSections() {
  const { t } = useT()
  const me = useMe(app).user?.id ?? null
  const data = useReadAction<Requests>(app, 'requestList', {}, { collections: ['requests', 'notices', 'councilRequests', 'councilNotices'] })
  // Requests the person just sent, from askPayInfo's answer, until the list has them: the list shows them at once (OPEN-302).
  const [sent, setSent] = useState<Request[]>([])
  const [asking, setAsking] = useState(false)
  const [open, setOpen] = useState<Request | null>(null)
  const [notice, setNotice] = useState<{ ref: string; name: string } | null>(null)
  const d = data.data
  if (!d) return null
  const stateOf = (r: Request) => t(r.late ? 'requestLate' : (`requestState_${r.state}` as Key))
  const tones = Object.fromEntries(Object.entries(STATE_TONES).map(([k, tone]) => [t(k === 'late' ? 'requestLate' : (`requestState_${k}` as Key)), tone]))
  const mine = ownRequests(d.requests, sent, me)
  const onSent = (made: Sent) => {
    if (!made.routed) setSent((s) => [{ ...made, late: false }, ...s])
    void data.refresh()
  }
  const year = Number(d.today.slice(0, 4))
  return (
    <>
      <Section
        title={t('myRequestsTitle')}
        description={t('myRequestsHint')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Help terms={['payInfo']} />
            <Button icon="add" onPress={() => setAsking(true)}>{t('askPayInfo')}</Button>
          </Stack>
        }
      >
        {mine.length ? (
          <Table
            columns={[
              { key: 'received', label: t('receivedOn'), type: 'date' },
              { key: 'due', label: t('dueOn'), type: 'date' },
              { key: 'state', label: t('state'), type: 'badge', tones },
            ]}
            rows={mine.map((r) => ({ id: r.id, received: r.receivedOn, due: r.dueOn, state: stateOf(r) }))}
            onRowPress={(id) => setOpen(mine.find((r) => r.id === id) ?? null)}
          />
        ) : (
          <EmptyState icon="message-circle" title={t('noMyRequestsTitle')} description={t('noMyRequestsHint')} />
        )}
      </Section>
      <CouncilSection data={d} />
      {d.hr ? (
        <Section title={t('requestsTitle')} description={t('requestsHint')}>
          {d.requests.some((r) => r.late) ? <Banner tone="danger" title={t('lateTitle', { n: d.requests.filter((r) => r.late).length })}>{t('lateHint')}</Banner> : null}
          {d.requests.length ? (
            <Table
              columns={[
                { key: 'person', label: t('person') },
                { key: 'under', label: t('requestUnder'), type: 'subtitle' },
                { key: 'received', label: t('receivedOn'), type: 'date' },
                { key: 'due', label: t('dueOn'), type: 'date' },
                { key: 'state', label: t('state'), type: 'badge', tones },
              ]}
              rows={d.requests.map((r) => ({ id: r.id, person: r.employeeName ?? t('viaWorksCouncil'), under: t(`requestKind_${r.kind}` as Key), received: r.receivedOn, due: r.dueOn, state: stateOf(r) }))}
              onRowPress={(id) => setOpen(d.requests.find((r) => r.id === id) ?? null)}
            />
          ) : (
            <EmptyState icon="inbox" title={t('noRequestsTitle')} description={t('noRequestsHint')} />
          )}
        </Section>
      ) : null}
      {d.hr ? (
        <Section title={t('noticeTitle')} description={t('noticeHint')}>
          <Table
            columns={[
              { key: 'entity', label: t('legalEntity') },
              { key: 'sent', label: t('noticeSentThisYear', { year }), type: 'date' },
              { key: 'people', label: t('noticePeople'), type: 'number', width: 'sm' },
            ]}
            rows={d.entities.map((e) => {
              const n = d.notices.find((x) => x.legalEntity === e.ref && x.year === year)
              return { id: e.ref, entity: e.name, sent: n?.sentOn ?? '', people: n ? String(n.people) : '' }
            })}
            onRowPress={(id) => setNotice(d.entities.find((e) => e.ref === id) ?? null)}
          />
        </Section>
      ) : null}
      <AskDialog open={asking} council={d.councilRoutes} jobs={d.jobs} kinds={d.componentKinds} onSent={onSent} onClose={() => setAsking(false)} />
      <RequestDialog request={open} hr={d.hr && open?.requester !== me} jobs={d.jobs} onSent={onSent} onClose={() => setOpen(null)} />
      <NoticeDialog entity={notice} onClose={() => setNotice(null)} />
    </>
  )
}

function AskDialog({ open, council, jobs, kinds, onSent, onClose }: { open: boolean; council: boolean; jobs: Job[]; kinds: string[]; onSent: (made: Sent) => void; onClose: () => void }) {
  const { t } = useT()
  const ask = useAction<Sent>(app, 'askPayInfo')
  const [question, setQuestion] = useState('')
  const [viaCouncil, setViaCouncil] = useState(false)
  const [job, setJob] = useState('')
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const kindOptions = (except: string) => [{ value: '', label: t('componentNone') }, ...kinds.filter((k) => k !== except).map((k) => ({ value: k, label: kindName(t, k) }))]
  async function submit() {
    const components = [...new Set([first, second].filter(Boolean))]
    if (await attempt(t, () => ask.run({ question: question.trim() || null, viaCouncil, comparisonJob: job || null, components }).then(onSent))) {
      setQuestion('')
      setViaCouncil(false)
      setJob('')
      setFirst('')
      setSecond('')
      onClose()
    }
  }
  return (
    <Dialog
      open={open}
      size="md"
      title={t('askPayInfo')}
      description={t('askHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={ask.loading} onPress={() => void submit()}>{t('sendRequest')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('questionOptional')} multiline value={question} onChange={setQuestion} placeholder={t('questionExample')} />
          <Select label={t('comparisonJobOptional')} value={job} searchable={jobs.length > 12} options={[{ value: '', label: t('ownJob') }, ...jobs.map((j) => ({ value: j.ref, label: j.name }))]} onChange={setJob} />
          <Select label={t('componentFirst')} value={first} options={kindOptions(second)} onChange={setFirst} />
          <Select label={t('componentSecond')} value={second} options={kindOptions(first)} onChange={setSecond} />
          <Text tone="muted" size="sm">{t('componentsHint')}</Text>
          {council ? <Switch label={t('viaCouncil')} description={t('viaCouncilHint')} checked={viaCouncil} onChange={setViaCouncil} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function RequestDialog({ request, hr, jobs, onSent, onClose }: { request: Request | null; hr: boolean; jobs: Job[]; onSent: (made: Sent) => void; onClose: () => void }) {
  const { t, date } = useT()
  const draft = useAction(app, 'draftAnswer')
  const send = useAction(app, 'sendAnswer')
  const withdraw = useAction(app, 'withdrawRequest')
  const ask = useAction<Sent>(app, 'askPayInfo')
  const delay = useAction(app, 'tellDelay')
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  // null while closed: the follow-up question of the person, HR's reason for a delay.
  const [followUp, setFollowUp] = useState<string | null>(null)
  const [delayReason, setDelayReason] = useState<string | null>(null)
  const [substitute, setSubstitute] = useState('')
  const [substituteReason, setSubstituteReason] = useState('')
  useEffect(() => {
    setText(request?.answerText ?? '')
    setEditing(false)
    setFollowUp(null)
    setDelayReason(null)
    setSubstitute(request?.substituteJob ?? '')
    setSubstituteReason(request?.substituteReason ?? '')
    // Filled when another request is opened or its draft arrives.
  }, [request?.id ?? null, request?.answerText ?? null])
  if (!request) return null
  const r = request
  const closed = r.state === 'answered' || r.state === 'withdrawn'
  const jobName = (ref: string | null) => jobs.find((j) => j.ref === ref)?.name ?? ''
  const runDraft = () => attempt(t, () => draft.run({ request: r.id, substituteJob: substitute || null, substituteReason: substitute ? substituteReason.trim() || null : null })).then((ok) => ok && onClose())
  const actions = hr ? (
    <Stack direction="horizontal" gap="sm" justify="end">
      <Button variant="secondary" onPress={onClose}>{t('close')}</Button>
      {delayReason !== null ? (
        <>
          <Button variant="secondary" onPress={() => setDelayReason(null)}>{t('cancel')}</Button>
          <Button variant="primary" loading={delay.loading} disabled={!delayReason.trim()} onPress={() => void attempt(t, () => delay.run({ request: r.id, reason: delayReason.trim() })).then((ok) => ok && onClose())}>{t('sendDelay')}</Button>
        </>
      ) : (
        <>
          {closed || r.kind !== 'entgtranspg' ? null : <Button variant="secondary" onPress={() => setDelayReason('')}>{t('tellDelay')}</Button>}
          {closed ? null : <Button variant="secondary" loading={draft.loading} disabled={Boolean(substitute) && !substituteReason.trim()} onPress={() => void runDraft()}>{t(r.state === 'drafted' ? 'draftAgain' : 'draftAnswer')}</Button>}
          {r.state === 'drafted' ? <Button variant="primary" loading={send.loading} disabled={!text.trim()} onPress={() => void attempt(t, () => send.run({ request: r.id, answerText: text })).then((ok) => ok && onClose())}>{t('sendAnswer')}</Button> : null}
        </>
      )}
    </Stack>
  ) : (
    <Stack direction="horizontal" gap="sm" justify="end">
      {closed ? null : <Button variant="danger" loading={withdraw.loading} onPress={() => void attempt(t, () => withdraw.run({ request: r.id })).then((ok) => ok && onClose())}>{t('withdraw')}</Button>}
      {r.state === 'answered' && followUp === null ? <Button variant="secondary" onPress={() => setFollowUp('')}>{t('askFollowUp')}</Button> : null}
      {followUp !== null ? (
        <>
          <Button variant="secondary" onPress={() => setFollowUp(null)}>{t('cancel')}</Button>
          <Button variant="primary" loading={ask.loading} disabled={!followUp.trim()} onPress={() => void attempt(t, () => ask.run({ followUpOf: r.id, question: followUp.trim() }).then(onSent)).then((ok) => ok && onClose())}>{t('sendFollowUp')}</Button>
        </>
      ) : (
        <Button variant="primary" onPress={onClose}>{t('close')}</Button>
      )}
    </Stack>
  )
  return (
    <Dialog open size="lg" title={hr ? t('requestOf', { name: r.employeeName ?? t('viaWorksCouncil') }) : t('myRequest')} description={t('requestDates', { received: date(r.receivedOn), due: date(r.dueOn) })} onClose={onClose} actions={actions}>
      <Stack gap="md">
        <Text tone="muted">{t(`requestKind_${r.kind}` as Key)} · {t(`channel_${r.channel}` as Key)}</Text>
        {r.followUpOf ? <Text tone="muted">{t('isFollowUp')}</Text> : null}
        {r.delayToldOn && !closed ? <Banner tone="warning">{t('delayTold', { date: date(r.delayToldOn), reason: r.delayReason ?? '' })}</Banner> : null}
        {r.question ? <Text>{r.question}</Text> : null}
        {r.comparisonJob ? <Text>{t('requestNamed', { job: jobName(r.comparisonJob) })}</Text> : null}
        {r.components?.length ? <Text>{t('requestComponents', { components: r.components.map((k) => kindName(t, k)).join(', ') })}</Text> : null}
        {delayReason !== null ? <TextField label={t('delayReason')} description={t('delayKeepsDue')} multiline value={delayReason} onChange={setDelayReason} /> : null}
        {hr && !closed && r.kind === 'directive' ? <Text tone="muted" size="sm">{t('directiveNoExtension')}</Text> : null}
        {followUp !== null ? <TextField label={t('followUpQuestion')} multiline value={followUp} onChange={setFollowUp} /> : null}
        {hr && !closed && r.comparisonJob && delayReason === null ? (
          <Stack gap="sm">
            <Select label={t('substituteJob')} value={substitute} searchable={jobs.length > 12} options={[{ value: '', label: t('substituteNone') }, ...jobs.filter((j) => j.ref !== r.comparisonJob).map((j) => ({ value: j.ref, label: j.name }))]} onChange={setSubstitute} />
            {substitute ? <TextField label={t('substituteReason')} multiline value={substituteReason} onChange={setSubstituteReason} /> : null}
          </Stack>
        ) : null}
        {hr && r.state === 'drafted' && editing ? (
          <TextField label={t('answer')} description={t('answerCheckHint')} multiline value={text} onChange={setText} />
        ) : (hr && r.state === 'drafted') || (r.answerText && (r.state === 'answered' || hr)) ? (
          <Stack gap="sm">
            {r.answeredOn ? <Text tone="muted" size="sm">{t('answeredOn', { date: date(r.answeredOn) })}</Text> : null}
            {hr && r.state === 'drafted' ? <Text tone="muted" size="sm">{t('answerCheckHint')}</Text> : null}
            {/* The text field shows a few lines only, so the answer is read as paragraphs and edited on demand. */}
            {(hr && r.state === 'drafted' ? text : (r.answerText ?? '')).split(/\n\n+/).map((para, i) => (
              <Text key={i}>{para}</Text>
            ))}
            {hr && r.state === 'drafted' ? (
              <Stack direction="horizontal">
                <Button variant="secondary" icon="edit" onPress={() => setEditing(true)}>{t('editAnswer')}</Button>
              </Stack>
            ) : null}
          </Stack>
        ) : (
          <Text tone="muted">{t(hr ? 'notDraftedYet' : 'waitingForAnswer')}</Text>
        )}
      </Stack>
    </Dialog>
  )
}

function NoticeDialog({ entity, onClose }: { entity: { ref: string; name: string } | null; onClose: () => void }) {
  const { t } = useT()
  const send = useAction(app, 'sendNotice')
  if (!entity) return null
  return (
    <Dialog
      open
      size="sm"
      title={t('noticeSendTitle', { name: entity.name })}
      description={t('noticeSendHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={send.loading} onPress={() => void attempt(t, () => send.run({ legalEntity: entity.ref })).then((ok) => ok && onClose())}>{t('noticeSend')}</Button>
        </Stack>
      }
    >
      <Text>{t('notifyNotice')}</Text>
    </Dialog>
  )
}
