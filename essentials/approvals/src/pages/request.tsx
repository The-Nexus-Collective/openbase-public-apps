import { useState } from 'react'
import { useAction, useCollection, usePeople } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, Page, PeopleField, Properties, Property, Section, Stack, Table, TextField } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { asked as askedIn, readPlan, type PlannedStep } from '../../shared/rules'
import { lineIn, linesOf, titleIn } from '../../shared/text'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, formatDate, formatDateTime, useAdmin, useT, type T } from '../i18n'

type Req = RecordOf<(typeof app)['collections']['requests']>
type Entry = RecordOf<(typeof app)['collections']['trail']>

const TONE = { pending: 'warning', approved: 'success', rejected: 'danger', withdrawn: 'neutral' } as const

function stepState(req: Req, index: number, step: PlannedStep, t: T): string {
  const current = (req.step ?? 0) - 1
  if (req.state === 'pending' && index === current) return step.escalated ? t('stepEscalated') : t('stepOpen')
  if (req.state === 'pending' && index > current) return t('stepLater')
  if (step.covered.length || (req.state === 'approved' && index <= (req.steps ?? 0) - 1)) return t('stepDone')
  return ''
}

function trailText(e: Entry, t: T, name: (id: string | null | undefined) => string, app: string | null | undefined): string {
  // The calling app by its name, which reads right in every sentence; "the app" only when it has none.
  const who = e.by ? name(e.by) : app || t('theApp')
  const people = (e.people ?? []).map((p) => name(p)).join(', ') || t('nobody')
  return t(`trail_${e.what}` as Key, { who, people, step: e.step ?? 0, for: name(e.forPerson), app: app || t('theApp') })
}

function Decision({ req, kind, onClose }: { req: Req; kind: 'approve' | 'reject' | 'withdraw' | null; onClose: () => void }) {
  const { t, locale } = useT()
  const [note, setNote] = useState('')
  const decide = useAction(app, 'decide')
  const withdraw = useAction(app, 'withdraw')
  async function submit() {
    if (!kind) return
    const ok = await attempt(t, () => (kind === 'withdraw' ? withdraw.run({ approval: req.id, note }) : decide.run({ approval: req.id, decision: kind, note })))
    if (ok) {
      setNote('')
      onClose()
    }
  }
  const title = kind === 'approve' ? t('approveTitle') : kind === 'reject' ? t('rejectTitle') : t('withdrawTitle')
  const last = (req.step ?? 0) >= (req.steps ?? 0)
  const text = kind === 'approve' ? t(last ? 'approveLastText' : 'approveNextText') : kind === 'reject' ? t('rejectText') : t('withdrawText')
  return (
    <Dialog
      open={kind !== null}
      title={title}
      description={`${titleIn(req, locale)}. ${text}`}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant={kind === 'approve' ? 'primary' : 'danger'} type="submit" loading={decide.loading || withdraw.loading}>
            {kind === 'approve' ? t('approve') : kind === 'reject' ? t('reject') : t('withdraw')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={kind === 'withdraw' ? t('reasonOptional') : t('noteOptional')} description={t('noteHint')} value={note} multiline onChange={setNote} />
      </Form>
    </Dialog>
  )
}

function Reassign({ req, open, onClose }: { req: Req; open: boolean; onClose: () => void }) {
  const { t } = useT()
  const [people, setPeople] = useState<string[]>([])
  const [note, setNote] = useState('')
  const run = useAction(app, 'reassignStep')
  async function submit() {
    if (await attempt(t, () => run.run({ approval: req.id, people, note }))) {
      setPeople([])
      setNote('')
      onClose()
    }
  }
  return (
    <Dialog
      open={open}
      title={t('reassignTitle')}
      description={t('reassignHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={run.loading} disabled={!people.length}>
            {t('reassign')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <PeopleField label={t('askInstead')} value={people} onChange={setPeople} />
        <TextField label={t('noteOptional')} description={t('noteHint')} value={note} multiline onChange={setNote} />
      </Form>
    </Dialog>
  )
}

export function RequestPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const { admin, me } = useAdmin()
  const id = params.id ?? ''
  const { items, loading } = useCollection(app, 'requests', { where: { id }, limit: 1 })
  const trail = useCollection(app, 'trail', { where: { request: id }, orderBy: { field: 'stamp', direction: 'asc' }, limit: 500 })
  const req = items[0]
  const plan = req ? readPlan(req.plan) : []
  const everyone = req ? [req.subject, req.requestedBy, ...(req.asked ?? []), ...(req.decidedBy ? [req.decidedBy] : []), ...plan.flatMap((s) => [...s.approvers, ...s.escalation, ...Object.values(s.substitutes).flat()])] : []
  const { name } = usePeople(app, { ids: [...new Set([...everyone, ...trail.items.flatMap((e) => [e.by, e.forPerson, ...(e.people ?? [])].filter((x): x is string => Boolean(x)))])] })
  const [dialog, setDialog] = useState<'approve' | 'reject' | 'withdraw' | null>(null)
  const [reassigning, setReassigning] = useState(false)
  if (!req) return <Page title={t('request')} icon="check-circle">{loading ? null : <EmptyState icon="lock" title={t('notFound')} />}</Page>

  const pending = req.state === 'pending'
  const mayDecide = pending && Boolean(me) && (req.approvers ?? []).includes(me!)
  const mayWithdraw = pending && (req.requestedBy === me || admin)
  const current = plan[(req.step ?? 0) - 1]
  const stuck = pending && current !== undefined && askedIn(current).length === 0
  const summary = linesOf(req.summary).map((l) => lineIn(l, locale))
  const confidential = linesOf(req.confidential).map((l) => lineIn(l, locale))

  return (
    <Page
      title={titleIn(req, locale)}
      icon="check-circle"
      breadcrumbs={[{ label: t('appName'), path: '/' }]}
      actions={
        <Stack direction="horizontal" gap="sm">
          {pending && admin && (
            <Button variant="ghost" icon="users" onPress={() => setReassigning(true)}>
              {t('reassign')}
            </Button>
          )}
          {mayWithdraw && (
            <Button variant="ghost" onPress={() => setDialog('withdraw')}>
              {t('withdraw')}
            </Button>
          )}
          {mayDecide && (
            <>
              <Button variant="secondary" icon="x" onPress={() => setDialog('reject')}>
                {t('reject')}
              </Button>
              <Button variant="primary" icon="check" onPress={() => setDialog('approve')}>
                {t('approve')}
              </Button>
            </>
          )}
        </Stack>
      }
    >
      {mayDecide && <Banner tone="info">{t('youDecide')}</Banner>}
      {stuck && <Banner tone="warning">{t('stuck')}</Banner>}
      <Properties columns={2}>
        <Property label={t('state')} type="badge" value={t(`state_${req.state}`)} tones={{ [t(`state_${req.state}`)]: TONE[req.state] }} />
        <Property label={t('from')} type="person" value={req.requestedBy} />
        <Property label={t('about')} type="person" value={req.subject} />
        <Property label={t('app')} value={req.callerName ?? ''} />
        <Property label={t('askedOn')} value={formatDate(req.askedAt ?? req.createdAt, locale)} />
        {pending && req.steps ? <Property label={t('step')} value={t('stepOf', { n: req.step ?? 0, total: req.steps })} /> : null}
        {pending ? <Property label={t('asked')} type="people" value={req.approvers ?? []} /> : null}
        {req.decidedBy ? <Property label={t('decidedBy')} type="person" value={req.decidedBy} /> : null}
        {req.decidedAt ? <Property label={t('decidedAt')} value={formatDate(req.decidedAt, locale)} /> : null}
        {req.note ? <Property label={t('note')} value={req.note} /> : null}
      </Properties>
      {summary.length > 0 && (
        <Section title={t('summary')} description={t('summaryHint')}>
          <Table columns={[{ key: 'label', label: t('summaryLine'), width: 'md' }, { key: 'value', label: t('value') }]} rows={summary.map((l, i) => ({ id: String(i), label: l.label, value: l.value }))} />
        </Section>
      )}
      {confidential.length > 0 && (
        <Section title={t('confidentialLines')} description={t('confidentialHint')}>
          <Table columns={[{ key: 'label', label: t('summaryLine'), width: 'md' }, { key: 'value', label: t('value') }]} rows={confidential.map((l, i) => ({ id: String(i), label: l.label, value: l.value }))} />
        </Section>
      )}
      {plan.length > 0 && (
        <Section
          title={t('steps')}
          description={t('stepsSectionHint')}
          actions={
            <Help
              topic={t('steps')}
              terms={[
                { term: 'step', text: 'term_step' },
                { term: 'stepMode', text: 'term_mode' },
                { term: 'statEscalated', text: 'term_escalation' },
                { term: 'substitute', text: 'term_substitute' },
              ]}
            />
          }
        >
          <Table
            columns={[
              { key: 'step', label: t('step'), width: 'sm' },
              { key: 'mode', label: t('stepMode'), width: 'md' },
              { key: 'people', label: t('approvers'), wrap: true },
              { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('stepDone')]: 'success', [t('stepOpen')]: 'warning', [t('stepEscalated')]: 'danger', [t('stepLater')]: 'neutral' } },
            ]}
            rows={plan.map((s, i) => {
              const subs = Object.entries(s.substitutes).flatMap(([a, ps]) => ps.map((p) => t('substituteFor', { name: name(p), approver: name(a) })))
              const people = [...s.approvers.map((p) => name(p)), ...subs, ...(s.escalated ? s.escalation.map((p) => t('escalatedTo', { name: name(p) })) : [])]
              return { id: String(i), step: String(i + 1), mode: t(s.mode === 'all' ? 'mode_all' : 'mode_any'), people: people.join(', ') || t('nobody'), state: stepState(req, i, s, t) }
            })}
          />
        </Section>
      )}
      <Section title={t('trail')} description={t('trailHint')}>
        {trail.error && <Banner tone="warning">{t('trailUnreadable', { reason: trail.error.message })}</Banner>}
        <Table
          columns={[
            { key: 'when', label: t('when'), width: 'lg' },
            { key: 'what', label: t('what'), wrap: true },
            { key: 'note', label: t('note'), wrap: true },
          ]}
          rows={trail.items.map((e) => ({ id: e.id, when: formatDateTime(e.stamp ? new Date(e.stamp).toISOString() : e.createdAt, locale), what: trailText(e, t, name, req.callerName), note: e.note ?? '' }))}
        />
      </Section>
      <Decision req={req} kind={dialog} onClose={() => setDialog(null)} />
      {admin && <Reassign req={req} open={reassigning} onClose={() => setReassigning(false)} />}
    </Page>
  )
}
