import { useMemo, useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  FileLink,
  Grid,
  Menu,
  useShellContext,
  type TableColumn,
  Select,
  Properties,
  Property,
  Stack,
  Stat,
  Table,
  TextField,
  notify,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { companionKeys, guestCells, matchesGuest, type Guest, type GuestFields } from '../../shared/guest-list'
import { response, purpose } from '../../shared/rsvp'
import { fill, useFormat, useStrings } from '../i18n'
import type { EventRow } from './event'
import { placeColumns, useGuestViews } from './GuestViews'

type GuestsResult = GuestFields & {
  guests: Guest[]
  tickets: Array<{ available: number | null }>
  totals: { declined: number; confirmed: number; waitlisted: number; cancelled: number; checkedIn: number; capacity: number; notMailed: number }
}

export function useGuests(event: string) {
  return useReadAction<GuestsResult>(app, 'guests', { event }, { collections: ['reservations', 'ticketTypes', 'eventTeams', 'events'] })
}

/** Who reserved, who waits and who arrived; cancelling, mailing again and exporting. */
export function GuestsView({ event, manage, organizer }: { event: EventRow; manage: boolean; organizer: boolean }) {
  const t = useStrings()
  const fmt = useFormat()
  const ticketed = event.registrationMode !== 'simple'
  const { data, error } = useGuests(event.id)
  const views = useGuestViews(event.id)
  const phone = useShellContext().formFactor === 'phone'
  const [variant, setVariant] = useState('')
  const [filter, setFilter] = useState('all')
  const cancel = useAction(app, 'organizerCancel')
  const resend = useAction(app, 'resendConfirmation')
  const exporter = useAction<{ file: FileRef }>(app, 'exportGuests')
  const [query, setQuery] = useState('')
  const [guestId, setGuestId] = useState<string | null>(null)
  const open = data?.guests.find((g) => g.id === guestId)
  const [confirming, setConfirming] = useState<Guest | null>(null)
  const [exported, setExported] = useState<{ file: FileRef; selection: string } | null>(null)

  const rows = useMemo(() => {
    if (!data) return []
    return data.guests
      .filter(g => matchesGuest(g, data, { filter, variant, query }))
      .map(g => ({
        id: g.id,
        ...guestCells(g, data),
        status: t.guests.statuses[g.status] ?? g.status,
        checkedIn: g.checkedInAt ? fmt.time(g.checkedInAt) : '',
        mail: g.mailState ? (t.guests.mailStates[g.mailState] ?? g.mailState) : '',
      }))
  }, [data, query, filter, variant, t, fmt.locale])

  if (error) return <Banner tone="warning">{t.team.denied}</Banner>
  if (!data) return null
  const questions = data.questions
  const variants = new Map(data.variants.map(v => [v.id, v.label]))
  for (const guest of data.guests) if (guest.variantLabel && !variants.has(guest.variantId)) variants.set(guest.variantId, guest.variantLabel)
  const confirmed = data.guests.filter((g) => g.status === 'confirmed').map((g) => response(questions, g.answers))
  const metrics = [
    { value: 'companion', label: t.team.companions },
    { value: 'hotel', label: t.team.hotel },
    { value: 'travel', label: t.team.travel },
  ] as const
  const shown = metrics.filter((m) => questions.some((q) => purpose(q) === m.value))
  const hasEmail = data.guests.some(row => row.email)
  const mixed = hasEmail && rows.some(row => !row.email)
  const { totals } = data
  const statusTones = {
    [t.guests.statuses.confirmed!]: 'success',
    [t.guests.statuses.waitlisted!]: 'warning',
    [t.guests.statuses.cancelled!]: 'neutral',
  } as const

  const available: TableColumn[] = [
    { key: 'name', label: t.guests.name },
    ...(companionKeys(questions).length ? [{ key: 'companion', label: t.guestViews.companion }] : []),
    ...(hasEmail ? [{ key: 'email', label: t.guests.email }] : []),
    ...(variants.size ? [{ key: 'variant', label: t.registration.variant }] : []),
    { key: 'status', label: t.guests.status, type: 'badge', tones: statusTones },
    ...(ticketed ? [{ key: 'ticket', label: t.guests.ticket }, { key: 'code', label: t.guests.code, hidden: true }] : []),
    { key: 'seats', label: t.guests.seats, type: 'number' },
    ...(ticketed ? [{ key: 'checkedIn', label: t.guests.checkedIn }] : []),
    ...(hasEmail ? [{ key: 'mail', label: t.guests.mail }] : []),
    { key: 'reserved', label: t.guests.reserved, type: 'relative' },
    ...questions.map(q => ({ key: 'answer_' + q.id, label: q.label, hidden: true })),
  ]
  const columns = placeColumns(available, views.layout)
  const layout = {
    order: columns.map(c => c.key),
    hidden: columns.filter(c => c.hidden).map(c => c.key),
    sizes: views.layout?.sizes ?? {},
  }
  const toggle = (hidden: string[]) => {
    if (columns.some(c => !hidden.includes(c.key))) views.update({ ...layout, hidden })
  }
  const visible = columns.filter(c => !c.hidden)
  const view = { columns: visible.map(({ key, label }) => ({ key, label })), filter, variant, query }
  const selection = JSON.stringify(view)
  const doExport = async () => {
    const { file } = await exporter.run({ event: event.id, view })
    setExported({ file, selection })
  }

  const onRowAction = async ({ rowId, actionId }: { rowId: string; actionId: string }) => {
    const guest = data.guests.find((g) => g.id === rowId)
    if (!guest) return
    if (actionId === 'cancel' && guest.status !== 'declined' && guest.status !== 'cancelled') setConfirming(guest)
    if (actionId === 'resend' && guest.email && guest.status !== 'cancelled') {
      try {
        await resend.run({ reservation: guest.id })
        void notify(t.guests.resent)
      } catch {
        void notify(t.common.error)
      }
    }
  }

  return (
    <Stack gap="lg">
      <Grid columns={ticketed ? 4 : 3} gap="md">
        <Stat label={t.guests.confirmed} value={`${totals.confirmed} / ${totals.capacity}`} />
        <Stat label={t.guests.waiting} value={String(totals.waitlisted)} />
        {ticketed && <Stat label={t.guests.arrived} value={String(totals.checkedIn)} />}
        <Stat label={t.experience.remaining} value={String(data.tickets.reduce((n, ticket) => n + (ticket.available ?? 0), 0))} />
      </Grid>
      <Grid columns={4} gap="md">
        <Stat label={t.team.declined} value={String(totals.declined)} />
        {shown.map((m) => (
          <Stat key={m.value} label={m.label} value={String(confirmed.filter((r) => r[m.value]).length)} />
        ))}
      </Grid>
      {data.guests.some((g) => g.mailState === 'not_set_up') ? (
        <Banner tone="warning">{t.team.mailMissing}</Banner>
      ) : totals.notMailed ? (
        <Banner tone="warning">{fill(t.guests.notMailed, { n: totals.notMailed })}</Banner>
      ) : null}
      <Stack direction="horizontal" gap="sm" align="end" justify="between" wrap>
        <Select
          label={t.team.replies}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t.team.all },
            ...Object.entries(t.guests.statuses).map(([value, label]) => ({ value, label })),
            ...shown,
            ...(ticketed ? [{ value: 'arrived', label: t.guests.arrived }] : []),
          ]}
        />
        {variants.size > 0 && <Select label={t.registration.variant} value={variant} onChange={setVariant}
          options={[{ value: '', label: t.registration.all }, ...Array.from(variants, ([value, label]) => ({ value, label }))]} />}
        <TextField label={t.guests.search} value={query} onChange={setQuery} size="sm" />
        {views.ready && views.controls(layout)}
        {views.ready && (phone || !rows.length) && (
          <Menu label={t.guestViews.columns}
            items={columns.map(c => ({ id: c.key, label: c.label, checked: !c.hidden, disabled: !c.hidden && visible.length === 1 }))}
            onSelect={key => toggle(layout.hidden.includes(key) ? layout.hidden.filter(k => k !== key) : [...layout.hidden, key])}
          />
        )}
        {organizer ? (
          <Stack direction="horizontal" gap="sm" align="center">
            {exported?.selection === selection ? <FileLink file={exported.file} /> : null}
            <Button
              variant="secondary"
              icon="download"
              loading={exporter.loading}
              onPress={() => void doExport().catch(() => notify(t.common.error))}
              disabled={!rows.length || !views.ready}
            >
              {t.guestViews.export}
            </Button>
          </Stack>
        ) : null}
      </Stack>
      {views.error && <Banner tone="warning">{t.guestViews.failed}</Banner>}
      {rows.length ? (
        <Table
          columns={phone ? visible : columns}
          columnsEditable={!phone && views.ready}
          columnsMovable={!phone && views.ready}
          columnsResizable={!phone && views.ready}
          onColumnsChange={toggle}
          onColumnLayoutChange={next => views.update({ ...layout, ...next })}
          rows={rows}
          rowMenu={
            manage
              ? [
                  ...(hasEmail && !mixed ? [{ id: 'resend', label: t.guests.resend, icon: 'mail' as const }] : []),
                  { id: 'cancel', label: t.guests.cancel, icon: 'x', tone: 'danger' },
                ]
              : []
          }
          onRowAction={(d) => void onRowAction(d)}
          onRowPress={(id) => setGuestId(id)}
          caption={fill(t.home.guests, { n: rows.length })}
        />
      ) : data.guests.length ? (
        <Stack align="center">
          <EmptyState title={t.experience.noResults} icon="users" />
          <Button
            onPress={() => {
              setQuery('')
              setFilter('all')
              setVariant('')
            }}
          >
            {t.experience.reset}
          </Button>
        </Stack>
      ) : (
        <EmptyState title={t.guests.empty} description={t.guests.emptyText} icon="users" />
      )}
      <Dialog open={!!open} title={open?.name ?? ''} side="right" onClose={() => setGuestId(null)}
        actions={mixed && manage && open?.email && open.status !== 'cancelled'
          ? <Button icon="mail" loading={resend.loading} onPress={() => void onRowAction({ rowId: open.id, actionId: 'resend' })}>{t.guests.resend}</Button>
          : undefined}>
        {open ? (
          <Properties>
            {open.email && <Property label={t.guests.email} value={open.email} />}
            {open.variantLabel && <Property label={t.registration.variant} value={variants.get(open.variantId) ?? open.variantLabel} />}
            {ticketed && <Property label={t.guests.ticket} value={open.ticket} />}
            <Property label={t.guests.seats} value={String(open.seats)} />
            <Property label={t.guests.status} value={t.guests.statuses[open.status] ?? open.status} />
            {ticketed && open.code ? <Property label={t.guests.code} value={open.code} /> : null}
            {ticketed && open.checkedInAt ? <Property label={t.guests.checkedIn} value={fmt.date(open.checkedInAt)} /> : null}
            {data.questions.map((q) => {
              const v = open.answers[q.id]
              return v === undefined ? null : <Property key={q.id} label={q.label} value={v === true ? '✓' : String(v)} />
            })}
          </Properties>
        ) : null}
      </Dialog>
      <Dialog
        open={!!confirming}
        title={t.guests.cancel}
        description={confirming ? fill(t.guests.cancelConfirm, { name: confirming.name }) : ''}
        size="sm"
        onClose={() => setConfirming(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setConfirming(null)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="danger"
              loading={cancel.loading}
              onPress={() => {
                const g = confirming
                setConfirming(null)
                if (g) void cancel.run({ reservation: g.id }).catch(() => notify(t.common.error))
              }}
            >
              {t.guests.cancel}
            </Button>
          </>
        }
      />
    </Stack>
  )
}
