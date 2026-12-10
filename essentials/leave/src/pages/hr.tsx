import { useState } from 'react'
import { useAction, useClient, useCollection, useReadAction, usePeople } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Dialog, EmptyState, Form, Page, PersonSelect, Section, Select, Stack, Table, Text, TextField, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import type { Finding } from '../../rules/core'
import app from '../../openbase.app'
import { localDay } from '../../shared/day'
import { ruleKey } from '../../shared/duties'
import { findingText } from '../../shared/findings'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, formatDate, formatNumber, typeName, useAccess, useT, useZones } from '../i18n'
import { RequestDialog, type Account } from './mine'

type Row = { personnelNumber: string; person: string; category: string; type: string; name: string | null; from: string; to: string; amount: number; unit: string; days: number; certificate: string }
type BalanceRow = { personnelNumber: string; person: string; year: number; part: string; granted: number; taken: number; expired: number; left: number; expiresOn: string; unit: string }

/** Semicolons and a byte order mark, so spreadsheet programs in every language open the file with its columns. */
function csv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const text = String(v)
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
}

function Export() {
  const { t, locale } = useT()
  const client = useClient(app)
  const { company } = useZones()
  const [chosen, setMonth] = useState<string | null>(null)
  const today = localDay(company).slice(0, 7)
  const month = chosen ?? today
  // This month, the twelve before it and the next one, by name in the reader's language.
  const months = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 13 + i, 1))
    return { value: d.toISOString().slice(0, 7), label: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d) }
  }).reverse()
  const run = useAction(app, 'monthExport')
  const balances = useAction(app, 'balanceExport')
  async function exportCsv() {
    let rows: Row[] = []
    const ok = await attempt(t, async () => {
      rows = ((await run.run({ month })) as { rows: Row[] }).rows
    })
    if (!ok) return
    const people = await client.people({ ids: [...new Set(rows.map((r) => r.person))] })
    const nameOf = new Map<string, string>(people.map((p: { id: string; name: string }) => [p.id, p.name]))
    const text = csv([
      [t('personnelNumber'), t('person'), t('category'), t('type'), t('from'), t('until'), t('takes'), t('calendarDays'), t('sickNote')],
      ...rows.map((r) => [r.personnelNumber, nameOf.get(r.person) ?? '', t(`category-${r.category}` as Key), typeName(t, r.type, r.name), formatDate(r.from, locale), formatDate(r.to, locale), `${formatNumber(r.amount, locale)} ${t(r.unit === 'hours' ? 'unit_hours' : 'unit_days')}`, r.days, r.certificate ? t(`certificate_${r.certificate}` as Key) : '']),
    ])
    const target = await saveFileDialog({ name: `${t('fileMonth', { month })}.csv` })
    if (target) await client.files.save(new Blob([text], { type: 'text/csv;charset=utf-8' }), target)
  }
  async function exportBalances() {
    let rows: BalanceRow[] = []
    const ok = await attempt(t, async () => {
      rows = ((await balances.run({})) as { rows: BalanceRow[] }).rows
    })
    if (!ok) return
    const people = await client.people({ ids: [...new Set(rows.map((r) => r.person))] })
    const nameOf = new Map<string, string>(people.map((p: { id: string; name: string }) => [p.id, p.name]))
    const text = csv([
      [t('personnelNumber'), t('person'), t('year'), t('part'), t('granted'), t('taken'), t('kind_expiry'), t('left'), t('expires'), t('unit')],
      ...rows.map((r) => [r.personnelNumber, nameOf.get(r.person) ?? '', r.year, t(`part_${r.part}` as Key), formatNumber(r.granted, locale), formatNumber(r.taken, locale), formatNumber(r.expired ?? 0, locale), formatNumber(r.left, locale), formatDate(r.expiresOn, locale), t(r.unit === 'hours' ? 'unit_hours' : 'unit_days')]),
    ])
    const target = await saveFileDialog({ name: `${t('fileBalances', { date: localDay(company) })}.csv` })
    if (target) await client.files.save(new Blob([text], { type: 'text/csv;charset=utf-8' }), target)
  }
  return (
    <Section
      title={t('exportMonth')}
      description={t('exportMonthHint')}
      actions={<Help topic={t('exportMonth')} terms={[{ term: 'payrollView', text: 'term_payrollView' }, { term: 'exportBalances', text: 'term_exportBalances' }]} />}
    >
      <Stack direction="horizontal" gap="sm" wrap>
        <Select label={t('month')} value={month} options={months} onChange={setMonth} />
        <Button variant="secondary" icon="download" loading={run.loading} onPress={() => void exportCsv()}>
          {t('exportCsv')}
        </Button>
        <Button variant="secondary" icon="download" loading={balances.loading} onPress={() => void exportBalances()}>
          {t('exportBalances')}
        </Button>
      </Stack>
    </Section>
  )
}

type Entry = { id: string; year: number; part: string; kind: string; amount: number; unit: string; label: string | null; rule: string | null; on: string | null; note: string | null; createdAt?: string; reverses?: string | null }

/** LD13: HR links a sick period to an earlier one of the same illness; no diagnosis is kept. */
function FollowsDialog({ absence, person, onClose }: { absence: string | null; person: string; onClose: () => void }) {
  const { t, locale } = useT()
  const earlier = useCollection(app, 'absences', { where: { person, type: 'sick', state: 'approved' }, orderBy: { field: 'startDate', direction: 'desc' }, limit: 50 })
  const mark = useAction(app, 'markCertificate')
  const [chosen, setChosen] = useState('')
  const current = earlier.items.find((a) => a.id === absence)
  const options = earlier.items.filter((a) => a.id !== absence && (!current || a.endDate < current.startDate))
  async function submit() {
    if (!absence || !chosen) return
    const ok = await attempt(t, () => mark.run({ absence, state: 'expected', followsIllness: chosen }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open={absence !== null}
      title={t('followsIllness')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={mark.loading} disabled={!chosen} onPress={() => void submit()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Select label={t('followsIllness')} value={chosen} options={options.map((a) => ({ value: a.id, label: `${formatDate(a.startDate, locale)} – ${formatDate(a.endDate, locale)}` }))} onChange={setChosen} />
    </Dialog>
  )
}

/** Every entry of a person's account, newest first: grants, bookings, adjustments, expiries, reductions. */
function Entries({ person, zone }: { person: string; zone: string }) {
  const { t, locale } = useT()
  const entries = useCollection(app, 'ledger', { where: { person }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const undo = useAction(app, 'undoAdjustment')
  const [taking, setTaking] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const list = entries.items as unknown as Entry[]
  const reversed = new Set(list.map((e) => e.reverses).filter(Boolean))
  // HR's own adjustments can be taken back; what the rules post follows the rules.
  const undoable = new Set(list.filter((e) => e.kind === 'adjustment' && !e.reverses && !reversed.has(e.id)).map((e) => e.id))
  if (!list.length) return null
  return (
    <>
      <Table
        columns={[{ key: 'year', label: t('year'), width: 'sm' }, { key: 'kind', label: t('entry') }, { key: 'amount', label: t('amount'), align: 'end' }, { key: 'what', label: t('note') }, { key: 'on', label: t('date') }]}
        rows={list.map((e) => ({ id: e.id, year: String(e.year), kind: `${t(`kind_${e.kind}` as Key)} · ${t(`part_${e.part}` as Key)}`, amount: formatNumber(e.amount, locale), what: e.note ?? (e.rule ? t(ruleKey(e.rule) as Key) : ''), on: formatDate(e.on ?? (e.createdAt ? localDay(zone, new Date(e.createdAt)) : null), locale) }))}
        rowActions={[{ id: 'undo', label: t('takeBack'), icon: 'undo' }]}
        onRowAction={(d) => {
          if (undoable.has(d.rowId)) setTaking(d.rowId)
          else void notify({ message: t('takeBackOnlyOwn') })
        }}
      />
      <Dialog
        open={taking !== null}
        title={t('takeBack')}
        onClose={() => setTaking(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setTaking(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={undo.loading}
              disabled={!why.trim()}
              onPress={() => void attempt(t, () => undo.run({ entry: taking!, note: why })).then((ok) => ok && (setTaking(null), setWhy('')))}
            >
              {t('takeBack')}
            </Button>
          </>
        }
      >
        <TextField label={t('note')} value={why} multiline onChange={setWhy} />
      </Dialog>
    </>
  )
}

/** One person's account for HR (L20, L23): the balance per year and part, every entry, adjustments and bookings for them. */
function PersonAccount() {
  const { t, locale } = useT()
  const [person, setPerson] = useState('')
  const account = useReadAction<Account>(app, 'account', person ? { person } : null, { collections: ['absences', 'ledger'] })
  const adjust = useAction(app, 'adjustAccount')
  const [adjusting, setAdjusting] = useState(false)
  const [booking, setBooking] = useState(false)
  const { company } = useZones()
  const [chosenYear, setYear] = useState<string | null>(null)
  const [part, setPart] = useState('statutory')
  const [amount, setAmount] = useState('')
  const [mode, setMode] = useState('add')
  const [on, setOn] = useState('')
  const [note, setNote] = useState('')
  const data = account.data
  const zone = data?.timeZone ?? company
  const year = chosenYear ?? localDay(zone).slice(0, 4)
  const unit = t(data?.unit === 'hours' ? 'unit_hours' : 'unit_days')
  async function submit() {
    if (!data?.employment) return
    const value = Number(amount)
    const ok = await attempt(t, () => adjust.run({ employment: data.employment!, year: Number(year), part: part as 'statutory', ...(mode === 'set' ? { setTo: value } : { amount: value }), ...(on ? { on } : {}), note }))
    if (ok) {
      setAdjusting(false)
      setAmount('')
      setNote('')
    }
  }
  return (
    <Section
      title={t('leaveAccount')}
      description={t('leaveAccountHint')}
      actions={
        <Help
          topic={t('leaveAccount')}
          terms={[
            { term: 'part', text: 'term_parts' },
            { term: 'adjust', text: 'term_adjust' },
            { term: 'book', text: 'term_book' },
            { term: 'takeBack', text: 'term_takeBack' },
          ]}
        />
      }
    >
      <PersonSelect app={app} label={t('person')} value={person || null} onChange={setPerson} />
      {!person && <EmptyState icon="user" title={t('pickPerson')} description={t('pickPersonHint')} />}
      {data && !data.employment && <Banner tone="info" title={t('noEmploymentHint')} />}
      {data?.employment && (
        <>
          <Table
            columns={[
              { key: 'year', label: t('year'), width: 'sm' },
              { key: 'part', label: t('part') },
              { key: 'granted', label: t('granted'), align: 'end' },
              { key: 'taken', label: t('taken'), align: 'end' },
              ...(data.lines.some((l) => (l.expired ?? 0) > 0) ? [{ key: 'expired', label: t('kind_expiry'), align: 'end' as const }] : []),
              ...(data.lines.some((l) => (l.paidOut ?? 0) > 0) ? [{ key: 'paidOut', label: t('kind_payout'), align: 'end' as const }] : []),
              { key: 'left', label: t('left'), align: 'end' },
              { key: 'expires', label: t('expires') },
            ]}
            rows={data.lines.map((l) => ({ id: `${l.year}:${l.part}`, year: String(l.year), part: t(`part_${l.part}` as Key), granted: formatNumber(l.granted, locale), taken: formatNumber(l.taken, locale), expired: formatNumber(l.expired ?? 0, locale), paidOut: formatNumber(l.paidOut ?? 0, locale), left: `${formatNumber(l.left, locale)} ${unit}`, expires: l.expiresOn ? formatDate(l.expiresOn, locale) : t('never') }))}
          />
          <Stack direction="horizontal" gap="sm" wrap>
            <Button variant="secondary" icon="edit" onPress={() => setAdjusting(true)}>
              {t('adjust')}
            </Button>
            <Button variant="secondary" icon="add" onPress={() => setBooking(true)}>
              {t('book')}
            </Button>
          </Stack>
          <Entries person={person} zone={zone} />
          <RequestDialog open={booking} account={data} person={person} onClose={() => setBooking(false)} />
        </>
      )}
      <Dialog
        open={adjusting}
        title={t('adjust')}
        onClose={() => setAdjusting(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setAdjusting(false)}>
              {t('cancel')}
            </Button>
            <Button variant="primary" type="submit" loading={adjust.loading} disabled={amount.trim() === '' || (mode === 'add' && !Number(amount)) || !note.trim()}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void submit()}>
          <TextField label={t('year')} type="number" value={year} onChange={setYear} />
          <Select label={t('part')} value={part} options={(['statutory', 'contractual', 'company'] as const).map((p) => ({ value: p, label: t(`part_${p}`) }))} onChange={setPart} />
          <Select label={t('adjustMode')} value={mode} options={[{ value: 'add', label: t('adjustAdd') }, { value: 'set', label: t('adjustSet') }]} onChange={setMode} />
          <TextField label={`${t(mode === 'set' ? 'left' : 'amount')} (${unit})`} type="number" value={amount} onChange={setAmount} />
          <TextField label={t('from')} type="date" value={on} onChange={setOn} />
          <TextField label={t('note')} value={note} multiline onChange={setNote} />
        </Form>
      </Dialog>
    </Section>
  )
}

/**
 * Company leave (L22): HR books a shutdown the works council agreed for everyone of a legal entity it covers. German
 * law only: Polish law sets leave per person (leave plan or agreement, art. 161–163 KP) and pays a stoppage (art. 81 KP),
 * so HR of Polish legal entities alone reads why it is not there (Till, 2026-12-10).
 */
function CompanyLeave() {
  const { t } = useT()
  const entities = useReadAction<{ entities: { ref: string; name: string; country: string | null }[] }>(app, 'legalEntities', {}, { collections: [] })
  const book = useAction(app, 'bookCompanyLeave')
  const [entity, setEntity] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [agreement, setAgreement] = useState('')
  const [result, setResult] = useState<{ booked: number; skipped: unknown[]; split: unknown[] } | null>(null)
  const all = entities.data?.entities ?? []
  const list = all.filter((e) => e.country === 'DE')
  // No legal entity is preselected: a shutdown booked for the wrong one reaches all its people. One alone is taken.
  const chosen = entity || (list.length === 1 ? list[0]!.ref : '')
  async function submit() {
    let out: { booked: number; skipped: unknown[]; split: unknown[] } | null = null
    const ok = await attempt(t, async () => {
      out = (await book.run({ legalEntity: chosen, startDate: from, endDate: until || from, reference: agreement })) as { booked: number; skipped: unknown[]; split: unknown[] }
    })
    if (ok) setResult(out)
  }
  if (!entities.data) return null
  if (!list.length) return all.some((e) => e.country === 'PL') ? <Section title={t('type_company-leave')} description={t('companyLeaveNotInPoland')} /> : null
  return (
    <Section title={t('type_company-leave')} description={t('companyLeaveHint')} actions={<Help topic={t('type_company-leave')} terms={[{ term: 'type_company-leave', text: 'term_companyLeave' }]} />}>
      <Form onSubmit={() => void submit()}>
        <Select label={t('legalEntity')} value={chosen} placeholder={t('chooseLegalEntity')} options={list.map((e) => ({ value: e.ref, label: e.name }))} onChange={setEntity} />
        <Stack direction="horizontal" gap="sm" wrap>
          <TextField label={t('from')} type="date" value={from} onChange={setFrom} />
          <TextField label={t('until')} type="date" value={until} onChange={setUntil} />
        </Stack>
        <TextField label={t('agreement')} value={agreement} onChange={setAgreement} />
        <Button variant="secondary" type="submit" loading={book.loading} disabled={!chosen || !from || !agreement.trim()}>
          {t('book')}
        </Button>
      </Form>
      {result && (
        <Banner
          tone={result.skipped.length ? 'warning' : 'success'}
          title={[
            t('bookedCount', { count: String(result.booked) }),
            ...(result.split.length ? [t('splitCount', { count: String(result.split.length) })] : []),
            ...(result.skipped.length ? [t('skippedCount', { count: String(result.skipped.length) })] : []),
          ].join(' · ')}
        />
      )}
    </Section>
  )
}

/** Maternity (L16, LD17, PL23): births HR records, the period the country rules compute and protection against dismissal. */
function Maternity() {
  const { t, locale } = useT()
  const births = useCollection(app, 'births', { orderBy: { field: 'periodFrom', direction: 'desc' }, limit: 100 })
  const save = useAction(app, 'saveBirth')
  const [open, setOpen] = useState<string | null>(null)
  const [person, setPerson] = useState('')
  const [expected, setExpected] = useState('')
  const [actual, setActual] = useState('')
  const [children, setChildren] = useState('1')
  const [premature, setPremature] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [hospital, setHospital] = useState('0')
  const [veryPremature, setVeryPremature] = useState(false)
  const [startOn, setStartOn] = useState('')
  // The fields the mother's country counts with (DE: MuSchG, PL: KP art. 180, 1802): both while no one is chosen.
  const country = useReadAction<Account>(app, 'account', open !== null && person ? { person } : null, { collections: [] }).data?.country ?? null
  const de = country !== 'PL'
  const pl = country !== 'DE'
  const edit = (id: string | null) => {
    const b = births.items.find((x) => x.id === id)
    setPerson(b?.person ?? '')
    setExpected(b?.expectedBirth ?? '')
    setActual(b?.actualBirth ?? '')
    setChildren(String(b?.children ?? 1))
    setPremature(Boolean(b?.premature))
    setDisabled(Boolean(b?.disabled))
    setHospital(String(b?.hospitalWeeks ?? 0))
    setVeryPremature(Boolean(b?.veryPremature))
    setStartOn(b?.startOn ?? '')
    setOpen(id ?? 'new')
  }
  async function submit() {
    const ok = await attempt(t, () =>
      save.run({
        ...(open && open !== 'new' ? { birth: open } : { person }),
        expectedBirth: expected,
        ...(actual ? { actualBirth: actual } : {}),
        children: Number(children) || 1,
        premature,
        disabled,
        hospitalWeeks: Number(hospital) || 0,
        veryPremature,
        ...(startOn ? { startOn } : {}),
      }),
    )
    if (ok) setOpen(null)
  }
  return (
    <Section title={t('maternity')} description={t('maternityHint')} actions={<Help topic={t('maternity')} terms={[{ term: 'maternity', text: 'term_maternity' }, { term: 'protectedUntil', text: 'term_protectedUntil' }]} />}>
      <Button variant="secondary" icon="add" onPress={() => edit(null)}>
        {t('newBirth')}
      </Button>
      {births.items.length > 0 && (
        <Table
          columns={[{ key: 'person', label: t('person'), type: 'person' }, { key: 'period', label: t('period') }, { key: 'until', label: t('protectedUntil') }, { key: 'notes', label: t('hints'), wrap: true }]}
          rows={births.items.map((b) => ({ id: b.id, person: b.person, period: b.periodFrom && b.periodTo ? `${formatDate(b.periodFrom, locale)} – ${formatDate(b.periodTo, locale)}` : '', until: formatDate(b.protectedUntil, locale), notes: (Array.isArray(b.notes) ? (b.notes as string[]) : []).map((n) => t(ruleKey(n) as Key)).join(' · ') }))}
          onRowPress={(id) => edit(id)}
        />
      )}
      <Dialog
        open={open !== null}
        title={t('maternity')}
        onClose={() => setOpen(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setOpen(null)}>
              {t('cancel')}
            </Button>
            <Button variant="primary" type="submit" loading={save.loading} disabled={!expected || (open === 'new' && !person)}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void submit()}>
          {open === 'new' && <PersonSelect app={app} label={t('person')} value={person || null} onChange={setPerson} />}
          <TextField label={t('expectedBirth')} type="date" value={expected} onChange={setExpected} />
          <TextField label={t('actualBirth')} type="date" value={actual} onChange={setActual} />
          <TextField label={t('childrenAtOnce')} type="number" value={children} onChange={setChildren} />
          <Checkbox label={t('premature')} checked={premature} onChange={setPremature} />
          {de && <Checkbox label={t('disabledChild')} checked={disabled} onChange={setDisabled} />}
          {pl && premature && <Checkbox label={t('veryPremature')} checked={veryPremature} onChange={setVeryPremature} />}
          {pl && premature && <TextField label={t('hospitalWeeks')} type="number" value={hospital} onChange={setHospital} />}
          {pl && <TextField label={t('startOn')} description={t('startOnHint')} type="date" value={startOn} onChange={setStartOn} />}
        </Form>
      </Dialog>
    </Section>
  )
}

/** HR for leave: what to look at, sick notes to mark, reductions to decide, the month's export. */
export function HrPage() {
  const { t, locale } = useT()
  const { hr } = useAccess()
  const found = useReadAction<{ findings: (Finding & { employment: string; person: string | null; name: string })[] }>(app, 'findings', hr ? {} : null, { collections: ['absences', 'certificates', 'reductions', 'notices'] })
  const notes = useCollection(app, 'certificates', { where: { state: 'expected' }, orderBy: { field: 'dueFrom', direction: 'asc' }, limit: 200 })
  const open = useCollection(app, 'reductions', { where: { state: 'open' }, limit: 200 })
  const mark = useAction(app, 'markCertificate')
  const decide = useAction(app, 'decideReduction')
  const [follows, setFollows] = useState<{ absence: string; person: string } | null>(null)
  const list = found.data?.findings ?? []
  const { name } = usePeople(app, { ids: [...new Set([...list.map((f) => f.person), ...notes.items.map((n) => n.person), ...open.items.map((r) => r.person)].filter((x): x is string => !!x))] })
  if (!hr) return <Page title={t('hrDesk')} icon="briefcase"><EmptyState icon="lock" title={t('errorForbidden')} description={t('hrOnlyHint')} /></Page>
  return (
    <Page title={t('hrDesk')} subtitle={t('hrDeskHint')} icon="briefcase" width="wide">
      <Section title={t('findings')} description={t('findingsHint')}>
        {found.error ? (
          <EmptyState icon="info" title={t('findingsFailed')} description={t('findingsFailedHint')} />
        ) : !found.data ? (
          <Text tone="muted">{t('findingsLoading')}</Text>
        ) : list.length ? (
          <Table
            columns={[{ key: 'person', label: t('person') }, { key: 'what', label: t('findings') }, { key: 'on', label: t('dueFrom') }]}
            rows={list.map((f, i) => {
              // HR Core's name first: it names people without an account and those who left the workspace.
              const who = f.name || (f.person ? name(f.person) : '')
              return { id: String(i), person: who, what: findingText(t, locale, f, who), on: f.on ? formatDate(f.on, locale) : '' }
            })}
          />
        ) : (
          <EmptyState icon="check-circle" title={t('noFindings')} description={t('noFindingsHint')} />
        )}
      </Section>
      {notes.items.length > 0 && (
        <Section title={t('sickNotes')} description={t('sickNotesHint')} actions={<Help topic={t('sickNotes')} terms={[{ term: 'sickNote', text: 'term_sickNote' }, { term: 'followsIllness', text: 'term_followsIllness' }]} />}>
          <Table
            columns={[{ key: 'person', label: t('person'), type: 'person' }, { key: 'due', label: t('dueFrom') }]}
            rows={notes.items.map((n) => ({ id: n.absence, person: n.person, due: formatDate(n.dueFrom, locale) }))}
            rowActions={[
              { id: 'received', label: t('markReceived'), icon: 'check' },
              { id: 'none', label: t('notNeeded'), icon: 'x' },
              { id: 'follows', label: t('followsIllness'), icon: 'link' },
            ]}
            onRowAction={(d) => {
              const n = notes.items.find((x) => x.absence === d.rowId)
              if (d.actionId === 'follows') setFollows(n ? { absence: n.absence, person: n.person } : null)
              else void attempt(t, () => mark.run({ absence: d.rowId, state: d.actionId === 'received' ? 'received' : 'none' }))
            }}
          />
          {follows && <FollowsDialog absence={follows.absence} person={follows.person} onClose={() => setFollows(null)} />}
        </Section>
      )}
      {open.items.length > 0 && (
        <Section title={t('reductions')} description={t('reductionsHint')} actions={<Help topic={t('reductions')} terms={[{ term: 'reductions', text: 'term_reduction' }, { term: 'declare', text: 'term_declare' }]} />}>
          <Table
            columns={[{ key: 'person', label: t('person'), type: 'person' }, { key: 'year', label: t('year'), width: 'sm' }, { key: 'amount', label: t('takes'), align: 'end', width: 'sm' }, { key: 'span', label: t('period') }]}
            rows={open.items.map((r) => ({ id: r.id, person: r.person, year: String(r.year), amount: formatNumber(r.amount, locale), span: `${formatDate(r.from, locale)} – ${formatDate(r.to, locale)}` }))}
            rowActions={[
              { id: 'declare', label: t('declare'), icon: 'check' },
              { id: 'dismiss', label: t('dismiss'), icon: 'x' },
            ]}
            onRowAction={(d) => void attempt(t, () => decide.run({ reduction: d.rowId, decision: d.actionId === 'declare' ? 'declare' : 'dismiss' }))}
          />
        </Section>
      )}
      <PersonAccount />
      <CompanyLeave />
      <Maternity />
      <Export />
    </Page>
  )
}
