import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Canvas, Checkbox, Command, EmptyState, List, ListItem, Menu, Page, Popover, Stack, Text, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { GridMessage, GridProps } from '../canvas/main'
import type { GridEvent } from '../canvas/grid-model'
import type { Holiday, Occurrence } from '../../shared/calendar'
import { addDays, addMonths, daysOf, findOccurrence, fmt, parseDay, rangeTitle, refreshAll, startOfMonth, startOfWeek, step, today, useCalendarLooks, useEvents, useOverview, usePrefs, type CalendarLook, type Prefs, type View } from '../cal'
import { useT, type T } from '../i18n'
import { ScopeDialog, useEventActions } from '../components/actions'
import { EventDetails } from '../components/details'
import { draftFrom, EventEditor, newDraft, type Draft, type EditorRequest } from '../components/editor'
import { QuickCreate } from '../components/quick-create'

const HOLIDAY_COLOR = '#0b8043'

function toGrid(e: Occurrence, look: CalendarLook | undefined): GridEvent {
  return {
    key: e.key,
    title: e.title,
    start: e.start,
    end: e.end,
    allDay: e.allDay,
    color: look?.color ?? '#039be5',
    location: e.location,
    response: e.response,
    cancelled: e.cancelled,
    editable: e.editable,
    recurring: e.recurring,
    transparent: e.transparent,
    video: Boolean(e.call) || e.conferences.length > 0,
  }
}

function holidayEvent(h: Holiday): GridEvent {
  return {
    key: `holiday:${h.date}`,
    title: h.name,
    start: h.date,
    end: addDays(h.date, 1),
    allDay: true,
    color: HOLIDAY_COLOR,
    location: '',
    response: null,
    cancelled: false,
    editable: false,
    recurring: false,
    transparent: true,
    video: false,
    info: true,
  }
}

function viewLabel(v: View, t: T['t']) {
  return v === 'day' ? t('day') : v === '3day' ? t('threeDays') : v === 'week' ? t('week') : v === 'month' ? t('month') : t('schedule')
}

const KEY_VIEWS: Record<string, View> = { d: 'day', x: '3day', w: 'week', m: 'month', a: 'schedule' }

export function CalendarScreen({ params }: { params: Record<string, string> }) {
  const i18n = useT()
  const { t, locale } = i18n
  const shell = useShellContext()
  const phone = shell.formFactor === 'phone'
  const navigate = useNavigate()
  const { prefs, save: savePrefs } = usePrefs()
  const overview = useOverview()
  const { calendars, primary } = overview
  const { looks, set: setLook } = useCalendarLooks(calendars)
  const actions = useEventActions(i18n)

  const [chosenView, setChosenView] = useState<View | null>(null)
  const view: View = chosenView ?? (phone ? prefs.phoneView : prefs.view)
  const [anchor, setAnchor] = useState(() => (params.at ? dayOf(params.at) : today()))
  const [direction, setDirection] = useState(0)
  const [scrollKey, setScrollKey] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [quick, setQuick] = useState<{ draft: Draft; calendar: string } | null>(null)
  const [editor, setEditor] = useState<EditorRequest | null>(null)
  const [jump, setJump] = useState(false)
  const [scheduleDays, setScheduleDays] = useState(30)

  const days = useMemo(() => (view === 'schedule' ? Array.from({ length: scheduleDays }, (_, i) => addDays(anchor, i)) : daysOf(view, anchor, prefs)), [view, anchor, prefs.weekStart, prefs.weekends, scheduleDays]) // eslint-disable-line react-hooks/exhaustive-deps
  const events = useEvents(days)

  const visible = useMemo(
    () => events.items.filter((e) => !looks.get(e.calendar)?.hidden && (prefs.declined || e.response !== 'DECLINED')),
    [events.items, looks, prefs.declined],
  )
  const holidays = events.holidays

  const deepLinked = useRef<string | null>(null)
  useEffect(() => {
    if (!params.uid) return
    const id = `${params.calendar}|${params.uid}|${params.at ?? ''}`
    if (deepLinked.current === id) return
    const hit = events.items.find((e) => e.uid === params.uid && e.calendar === params.calendar && (!params.at || e.start === params.at)) ?? events.items.find((e) => e.uid === params.uid)
    if (hit) {
      deepLinked.current = id
      setSelected(hit.key)
    }
  }, [params.uid, params.calendar, params.at, events.items])

  const setView = useCallback(
    (v: View) => {
      setChosenView(v)
      setDirection(0)
      if (v !== 'schedule') setScheduleDays(30)
      void savePrefs(phone ? { phoneView: v } : { view: v }).catch(() => undefined)
    },
    [savePrefs, phone],
  )
  const go = useCallback(
    (n: number) => {
      setDirection(n)
      setAnchor((a) => step(view, a, n))
    },
    [view],
  )
  const goToday = useCallback(() => {
    const d = today()
    setDirection(d > anchor ? 1 : d < anchor ? -1 : 0)
    setAnchor(d)
    setScrollKey((k) => k + 1)
  }, [anchor])

  const writableCalendar = primary && !primary.readOnly && (primary.own || primary.canSend) ? primary.id : (calendars.find((c) => c.own && !c.readOnly)?.id ?? '')
  const startCreate = useCallback(
    (start: string, end: string, allDay: boolean, full = false) => {
      if (!writableCalendar) return
      const draft = newDraft(start, end, allDay, prefs)
      setSelected(null)
      if (full || phone) setEditor({ mode: 'new', calendar: writableCalendar, draft })
      else setQuick({ draft, calendar: writableCalendar })
    },
    [writableCalendar, prefs, phone],
  )
  const createNow = useCallback(() => {
    const now = new Date()
    const base = parseDay(view === 'schedule' || anchor === today() ? today() : anchor)
    base.setHours(anchor === today() || view === 'schedule' ? now.getHours() + 1 : 9, 0, 0, 0)
    startCreate(base.toISOString(), new Date(base.getTime() + prefs.duration * 60_000).toISOString(), false, true)
  }, [anchor, view, prefs.duration, startCreate])

  const shortcut = useCallback(
    (key: string, mod: boolean) => {
      if (mod) return
      const k = key.toLowerCase()
      if (KEY_VIEWS[k]) setView(KEY_VIEWS[k]!)
      else if (k === 't') goToday()
      else if (k === 'c') createNow()
      else if (k === 'j' || k === 'n' || key === 'ArrowRight') go(1)
      else if (k === 'k' || k === 'p' || key === 'ArrowLeft') go(-1)
      else if (k === 'g') setJump(true)
      else if (key === 'Escape') setSelected(null)
    },
    [setView, goToday, createNow, go],
  )

  const onMessage = useCallback(
    (m: GridMessage) => {
      if (m.type === 'create') startCreate(m.start, m.end, m.allDay)
      else if (m.type === 'open') {
        if (!m.key.startsWith('holiday:')) setSelected(m.key)
      } else if (m.type === 'change') {
        const occ = findOccurrence(events.items, m.key)
        if (occ?.editable) void actions.move(occ, { start: m.start, end: m.end, allDay: m.allDay })
      } else if (m.type === 'navigate') go(m.step)
      else if (m.type === 'showDay') {
        setDirection(0)
        setAnchor(m.date)
        setView('day')
      } else if (m.type === 'key') shortcut(m.key, m.mod)
    },
    [startCreate, events.items, actions, go, setView, shortcut],
  )

  const quickColor = quick ? (looks.get(quick.calendar)?.color ?? '#039be5') : '#039be5'
  const gridProps: GridProps | null =
    view === 'schedule'
      ? null
      : {
          view,
          days,
          ...(view === 'month' ? { month: anchor.slice(0, 7) } : {}),
          today: today(),
          events: [...holidays.map(holidayEvent), ...visible.map((e) => toGrid(e, looks.get(e.calendar)))],
          selected,
          draft: quick ? { start: quick.draft.start, end: quick.draft.end, allDay: quick.draft.allDay, color: quickColor } : null,
          duration: prefs.duration,
          scrollKey: `${view}:${scrollKey}`,
          direction,
          labels: { noTitle: t('noTitle'), more: t('more'), allDay: t('allDay'), busy: t('busy'), declined: t('declined'), tentative: t('tentative'), pending: t('pending') },
        }

  const selectedEvent = findOccurrence(events.items, selected)
  const noCalendars = !overview.loading && overview.data && calendars.length === 0

  const navControls = (
    <Stack direction="horizontal" gap="xs" align="center">
      <Button variant="secondary" size="sm" onPress={goToday}>
        {t('today')}
      </Button>
      <Button variant="ghost" size="sm" icon="chevron-left" label={t('previous')} onPress={() => go(-1)} />
      <Button variant="ghost" size="sm" icon="chevron-right" label={t('next')} onPress={() => go(1)} />
      {phone ? null : (
        <Popover icon="calendar" label={t('goToDate')} size="sm" variant="ghost" open={jump} onOpenChange={setJump} width="md">
          <MiniMonthPicker
            anchor={anchor}
            weekStart={prefs.weekStart}
            i18n={i18n}
            onPick={(d) => {
              setDirection(d > anchor ? 1 : d < anchor ? -1 : 0)
              setAnchor(d)
              setJump(false)
            }}
          />
        </Popover>
      )}
      <Popover icon="layers" label={t('myCalendars')} size="sm" variant="ghost" width="sm">
        <Stack gap="sm">
          {calendars.map((c) => (
            <Checkbox key={c.id} label={c.own ? c.name : `${c.name} · ${c.accountName}`} checked={!looks.get(c.id)?.hidden} onChange={(on) => void setLook(c.id, { hidden: !on })} />
          ))}
          <Checkbox label={t('holidaysName')} checked disabled />
          <Button variant="ghost" size="sm" icon="settings" onPress={() => navigate('/settings')}>
            {t('settings')}
          </Button>
        </Stack>
      </Popover>
      <Button variant="primary" size="sm" icon="add" disabled={!writableCalendar} onPress={createNow}>
        {t('create')}
      </Button>
      {phone ? null : (
        <Menu
          icon="more"
          size="sm"
          variant="ghost"
          items={[
            { id: 'refresh', label: t('refresh'), icon: 'refresh' },
            { id: 'settings', label: t('settings'), icon: 'settings' },
          ]}
          onSelect={(id) => {
            if (id === 'refresh') void refreshAll()
            if (id === 'settings') navigate('/settings')
          }}
        />
      )}
    </Stack>
  )

  return (
    <Page
      width="full"
      bar={!phone}
      title={rangeTitle(view === 'schedule' ? 'day' : view, view === 'schedule' ? [anchor] : days, locale)}
      views={(['day', '3day', 'week', 'month', 'schedule'] as View[]).map((v) => ({ value: v, label: viewLabel(v, t) }))}
      view={view}
      onViewChange={(v) => setView(v as View)}
      onRefresh={phone || view === 'schedule' ? refreshAll : undefined}
      actions={navControls}
    >
      <Command label={t('keyToday')} shortcut="T" group={t('shortcuts')} onRun={goToday} />
      <Command label={t('keyCreate')} shortcut="C" group={t('shortcuts')} onRun={createNow} />
      <Command label={t('keyNext')} shortcut="J" group={t('shortcuts')} onRun={() => go(1)} />
      <Command label={t('keyPrevious')} shortcut="K" group={t('shortcuts')} onRun={() => go(-1)} />
      <Command label={t('goToDate')} shortcut="G" group={t('shortcuts')} onRun={() => setJump(true)} />
      {(Object.entries(KEY_VIEWS) as [string, View][]).map(([k, v]) => (
        <Command key={k} label={viewLabel(v, t)} shortcut={k.toUpperCase()} group={t('shortcuts')} onRun={() => setView(v)} />
      ))}

      {noCalendars ? (
        <EmptyState icon="calendar" title={t('noCalendar')} description={t('noCalendarText')} />
      ) : gridProps ? (
        <Canvas<GridProps, GridMessage> entry="grid" bare fill label={t('appName')} props={gridProps} onMessage={onMessage} />
      ) : (
        <Schedule
          from={anchor}
          items={visible}
          holidays={holidays}
          looks={looks}
          loading={events.loadingFirst}
          selected={selected}
          i18n={i18n}
          onOpen={setSelected}
          onMore={() => setScheduleDays((n) => n + 30)}
        />
      )}

      <EventDetails
        event={selectedEvent}
        calendars={calendars}
        looks={looks}
        i18n={i18n}
        onClose={() => setSelected(null)}
        onEdit={(e, detail) => {
          setSelected(null)
          setEditor({ mode: 'edit', calendar: e.calendar, occurrence: e, draft: draftFrom(e, detail) })
        }}
        onDuplicate={(e, detail) => {
          setSelected(null)
          const draft = { ...draftFrom(e, detail), title: e.title }
          setEditor({ mode: 'duplicate', calendar: e.editable ? e.calendar : writableCalendar, draft })
        }}
      />
      <QuickCreate
        draft={quick?.draft ?? null}
        calendar={quick?.calendar ?? writableCalendar}
        calendars={calendars}
        prefs={prefs}
        i18n={i18n}
        onClose={() => setQuick(null)}
        onMore={(draft, calendar) => {
          setQuick(null)
          setEditor({ mode: 'new', calendar, draft })
        }}
      />
      <EventEditor request={editor} calendars={calendars} looks={looks} prefs={prefs} i18n={i18n} onClose={() => setEditor(null)} />
      <ScopeDialog i18n={i18n} />
    </Page>
  )
}

function dayOf(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? today() : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function MiniMonthPicker({
  anchor,
  weekStart,
  i18n,
  onPick,
}: {
  anchor: string
  weekStart: Prefs['weekStart']
  i18n: T
  onPick: (day: string) => void
}) {
  const { t, locale } = i18n
  const [cursor, setCursor] = useState(() => startOfMonth(anchor))
  useEffect(() => {
    setCursor(startOfMonth(anchor))
  }, [anchor])

  const f = fmt(locale)
  const narrowDay = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'narrow' }), [locale])
  const todayStr = today()
  const monthPrefix = cursor.slice(0, 7)
  const cells = useMemo(() => {
    const first = startOfWeek(startOfMonth(cursor), weekStart)
    return Array.from({ length: 42 }, (_, i) => addDays(first, i))
  }, [cursor, weekStart])
  const headers = useMemo(() => cells.slice(0, 7).map((d) => narrowDay.format(parseDay(d))), [cells, narrowDay])

  return (
    <Stack gap="sm">
      <Stack direction="horizontal" gap="xs" align="center" justify="between">
        <Text size="sm" weight="semibold">{f.monthYear.format(parseDay(cursor))}</Text>
        <Stack direction="horizontal" gap="none" align="center">
          <Button variant="ghost" size="sm" icon="chevron-left" label={t('previous')} onPress={() => setCursor((c) => startOfMonth(addMonths(c, -1)))} />
          <Button variant="ghost" size="sm" onPress={() => onPick(todayStr)}>{t('today')}</Button>
          <Button variant="ghost" size="sm" icon="chevron-right" label={t('next')} onPress={() => setCursor((c) => startOfMonth(addMonths(c, 1)))} />
        </Stack>
      </Stack>
      <Stack gap="xs">
        <Stack direction="horizontal" gap="xs" justify="between">
          {headers.map((h, i) => (
            <Text key={i} size="xs" tone="muted">{h}</Text>
          ))}
        </Stack>
        {Array.from({ length: 6 }, (_, weekIdx) => {
          const rowDays = cells.slice(weekIdx * 7, weekIdx * 7 + 7)
          return (
            <Stack key={rowDays[0]} direction="horizontal" gap="xs" justify="between">
              {rowDays.map((d) => {
                const inMonth = d.startsWith(monthPrefix)
                const isSelected = d === anchor
                const isToday = d === todayStr
                return (
                  <Button
                    key={d}
                    size="sm"
                    variant={isSelected ? 'primary' : isToday ? 'secondary' : 'ghost'}
                    onPress={() => onPick(d)}
                  >
                    {inMonth ? String(parseDay(d).getDate()) : `${parseDay(d).getDate()}`}
                  </Button>
                )
              })}
            </Stack>
          )
        })}
      </Stack>
    </Stack>
  )
}

type ScheduleProps = {
  from: string
  items: Occurrence[]
  holidays: Holiday[]
  looks: Map<string, CalendarLook>
  loading: boolean
  selected: string | null
  i18n: T
  onOpen: (key: string) => void
  onMore: () => void
}

function Schedule({ from, items, holidays, loading, selected, i18n, onOpen, onMore }: ScheduleProps) {
  const { t, locale } = i18n
  const f = fmt(locale)
  const groups = useMemo(() => {
    const byDay = new Map<string, { holidays: Holiday[]; events: Occurrence[] }>()
    const slot = (d: string) => {
      let g = byDay.get(d)
      if (!g) byDay.set(d, (g = { holidays: [], events: [] }))
      return g
    }
    for (const h of holidays) if (h.date >= from) slot(h.date).holidays.push(h)
    for (const e of items) {
      const first = e.allDay ? e.start.slice(0, 10) : dayOf(e.start)
      const lastExclusive = e.allDay ? e.end.slice(0, 10) : dayOf(new Date(new Date(e.end).getTime() - 1).toISOString())
      for (let d = first < from ? from : first, n = 0; n < 60 && (e.allDay ? d < lastExclusive : d <= lastExclusive); d = addDays(d, 1), n++) slot(d).events.push(e)
    }
    return [...byDay.entries()].filter(([d]) => d >= from).sort(([a], [b]) => (a < b ? -1 : 1))
  }, [from, items, holidays])

  if (loading) return <Text tone="muted">{t('loading')}</Text>
  if (!groups.length)
    return (
      <Stack gap="md">
        <EmptyState icon="calendar" title={t('nothingPlanned')} description={t('nothingPlannedText')} />
        <Button variant="ghost" onPress={onMore}>
          {t('loadMore')}
        </Button>
      </Stack>
    )
  const todayStr = today()
  return (
    <Stack gap="md">
      {groups.map(([day, g]) => {
        const date = parseDay(day)
        const sorted = [...g.events].sort((a, b) => Number(b.allDay) - Number(a.allDay) || (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
        return (
          <Stack key={day} gap="xs">
            <Text weight="semibold" tone={day === todayStr ? 'default' : 'muted'}>
              {day === todayStr ? `${t('today')} · ${f.dayLong.format(date)}` : date.getFullYear() === new Date().getFullYear() ? f.dayLong.format(date) : f.dayLongYear.format(date)}
            </Text>
            <List>
              {g.holidays.map((h) => (
                <ListItem key={h.date + h.name} title={h.name} subtitle={t('holidaysName')} icon="globe" quiet />
              ))}
              {sorted.map((e) => (
                <ListItem
                  key={`${e.key}@${day}`}
                  title={e.title || t('noTitle')}
                  subtitle={[e.allDay ? t('allDay') : timeRange(e, day, f.time), e.location].filter(Boolean).join(' · ')}
                  icon={e.call || e.conferences.length ? 'video' : e.recurring ? 'refresh' : 'calendar'}
                  selected={selected === e.key}
                  quiet={e.response === 'DECLINED' || e.cancelled}
                  {...(e.response === 'NEEDS-ACTION' ? { marker: 'clock', markerLabel: t('pending') } : e.response === 'TENTATIVE' ? { marker: 'circle', markerLabel: t('tentative') } : {})}
                  onPress={() => onOpen(e.key)}
                />
              ))}
            </List>
          </Stack>
        )
      })}
      <Button variant="ghost" onPress={onMore}>
        {t('loadMore')}
      </Button>
    </Stack>
  )
}

function timeRange(e: Occurrence, day: string, time: Intl.DateTimeFormat): string {
  const s = new Date(e.start)
  const en = new Date(e.end)
  const startsToday = dayOf(e.start) === day
  const endsToday = dayOf(e.end) === day
  return `${startsToday ? time.format(s) : '…'} – ${endsToday ? time.format(en) : '…'}`
}
