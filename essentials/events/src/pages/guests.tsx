import { useMemo, useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, FileLink, Grid, Select, Properties, Property, Stack, Stat, Table, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { response, purpose } from '../../shared/rsvp'
import { fill, useFormat, useStrings } from '../i18n'
import type { EventRow } from './event'

type Guest = {
  id: string
  name: string
  email: string
  seats: number
  status: 'declined' | 'confirmed' | 'waitlisted' | 'cancelled'
  code: string
  ticket: string
  answers: Record<string, string | boolean>
  checkedInAt: string | null
  mailState: string | null
  createdAt: string
}

type GuestsResult = {
  guests: Guest[]
  totals: { declined: number; confirmed: number; waitlisted: number; cancelled: number; checkedIn: number; capacity: number; notMailed: number }
  questions: Array<{ id: string; label: string }>
}

export function useGuests(event: string) {
  return useReadAction<GuestsResult>(app, 'guests', { event }, { collections: ['reservations', 'ticketTypes', 'eventTeams', 'events'] })
}

/** Who reserved, who waits and who arrived; cancelling, mailing again and exporting. */
export function GuestsView({ event, manage, organizer }: { event: EventRow; manage: boolean; organizer: boolean }) {
  const t = useStrings()
  const fmt = useFormat()
  const { data, error } = useGuests(event.id)
  const [filter, setFilter] = useState('all')
  const cancel = useAction(app, 'organizerCancel')
  const resend = useAction(app, 'resendConfirmation')
  const exporter = useAction<{ file: FileRef }>(app, 'exportGuests')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Guest | null>(null)
  const [confirming, setConfirming] = useState<Guest | null>(null)
  const [exported, setExported] = useState<FileRef | null>(null)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (data?.guests ?? [])
      .filter((g) => {
        if (filter === 'hotel' || filter === 'travel' || filter === 'companion') {
          if (g.status !== 'confirmed' || !response(event.page?.form.questions ?? [], g.answers)[filter]) return false
        } else if (filter !== 'all' && g.status !== filter) return false
        return !q || [g.name, g.email, g.code, ...Object.values(g.answers)].some((v) => String(v).toLowerCase().includes(q))
      })
      .map((g) => ({
        id: g.id,
        name: g.name,
        email: g.email,
        ticket: g.ticket,
        ...Object.fromEntries((data?.questions ?? []).map(({ id }) => [`answer_${id}`, g.answers[id] === true ? '✓' : String(g.answers[id] ?? '')])),
        seats: g.seats,
        status: t.guests.statuses[g.status] ?? g.status,
        code: g.code,
        checkedIn: g.checkedInAt ? fmt.time(g.checkedInAt) : '',
        mail: g.mailState ? (t.guests.mailStates[g.mailState] ?? g.mailState) : '',
        reserved: g.createdAt,
      }))
  }, [data, query, filter, event.page, t, fmt])

  if (error) return <Banner tone="warning">{t.team.denied}</Banner>
  if (!data) return null
  const questions = event.page?.form.questions ?? []
  const confirmed = data.guests.filter((g) => g.status === 'confirmed').map((g) => response(questions, g.answers))
  const metrics = [
    { value: 'companion', label: t.team.companions },
    { value: 'hotel', label: t.team.hotel },
    { value: 'travel', label: t.team.travel },
  ] as const
  const shown = metrics.filter((m) => questions.some((q) => purpose(q) === m.value))
  const { totals } = data
  const statusTones = { [t.guests.statuses.confirmed!]: 'success', [t.guests.statuses.waitlisted!]: 'warning', [t.guests.statuses.cancelled!]: 'neutral' } as const

  const doExport = async () => {
    const r = await exporter.run({ event: event.id })
    setExported(r.file)
  }

  const onRowAction = async ({ rowId, actionId }: { rowId: string; actionId: string }) => {
    const guest = data.guests.find((g) => g.id === rowId)
    if (!guest) return
    if (actionId === 'cancel' && guest.status !== 'declined' && guest.status !== 'cancelled') setConfirming(guest)
    if (actionId === 'resend' && guest.status !== 'cancelled') {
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
      <Grid columns={4} gap="md">
        <Stat label={t.guests.confirmed} value={`${totals.confirmed} / ${totals.capacity}`} />
        <Stat label={t.guests.waiting} value={String(totals.waitlisted)} />
        <Stat label={t.guests.arrived} value={String(totals.checkedIn)} />
        <Stat label={t.guests.capacity} value={String(Math.max(0, totals.capacity - totals.confirmed))} />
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
          options={[{ value: 'all', label: t.team.all }, ...Object.entries(t.guests.statuses).map(([value, label]) => ({ value, label })), ...shown]}
        />
        <TextField label={t.guests.search} value={query} onChange={setQuery} size="sm" />
        {organizer ? (
          <Stack direction="horizontal" gap="sm" align="center">
            {exported ? <FileLink file={exported} /> : null}
            <Button
              variant="secondary"
              icon="download"
              loading={exporter.loading}
              onPress={() => void doExport().catch(() => notify(t.common.error))}
              disabled={!data.guests.length}
            >
              {t.guests.export}
            </Button>
          </Stack>
        ) : null}
      </Stack>
      {data.guests.length ? (
        <Table
          columns={[
            { key: 'name', label: t.guests.name },
            { key: 'email', label: t.guests.email, type: 'subtitle' },
            { key: 'ticket', label: t.guests.ticket },
            { key: 'seats', label: t.guests.seats, type: 'number' },
            { key: 'status', label: t.guests.status, type: 'badge', tones: statusTones },
            ...data.questions.map((q) => ({ key: `answer_${q.id}`, label: q.label })),
            { key: 'code', label: t.guests.code },
            { key: 'checkedIn', label: t.guests.checkedIn },
            { key: 'mail', label: t.guests.mail },
            { key: 'reserved', label: t.guests.reserved, type: 'relative' },
          ]}
          rows={rows}
          rowMenu={
            manage
              ? [
                  { id: 'resend', label: t.guests.resend, icon: 'mail' },
                  { id: 'cancel', label: t.guests.cancel, icon: 'x', tone: 'danger' },
                ]
              : []
          }
          onRowAction={(d) => void onRowAction(d)}
          onRowPress={(id) => setOpen(data.guests.find((g) => g.id === id) ?? null)}
          caption={fill(t.home.guests, { n: rows.length })}
        />
      ) : (
        <EmptyState title={t.guests.empty} description={t.guests.emptyText} icon="users" />
      )}
      <Dialog open={!!open} title={open?.name ?? ''} side="right" onClose={() => setOpen(null)}>
        {open ? (
          <Properties>
            <Property label={t.guests.email} value={open.email} />
            <Property label={t.guests.ticket} value={open.ticket} />
            <Property label={t.guests.seats} value={String(open.seats)} />
            <Property label={t.guests.status} value={t.guests.statuses[open.status] ?? open.status} />
            {open.code ? <Property label={t.guests.code} value={open.code} /> : null}
            {open.checkedInAt ? <Property label={t.guests.checkedIn} value={fmt.date(open.checkedInAt)} /> : null}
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
