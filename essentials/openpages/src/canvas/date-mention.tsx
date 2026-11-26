import { createReactInlineContentSpec } from '@blocknote/react'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { EditorView } from 'prosemirror-view'
import { DATE_FORMATS, HOURS } from '../../shared/blocks/dates'
import { addDays, dateLabel, localDay, rangeShown, typedDates } from './dates'
import { useWords, type Words } from './words'

type DateProps = { date: string; time: string; id: string; end: string; format: string; hours: string; zone: string }
const REMIND_CHOICES = ['on', 'm5', 'm10', 'm15', 'm30', 'h1', 'h2', 'before', 'before2', 'before7'] as const
const TIMED_ONLY = new Set(['m5', 'm10', 'm15', 'm30', 'h1', 'h2'])
const DAY_TIME = '09:00'
export type ReminderAsk = { mention: string; date: string; time: string; remind: string; zone: string }

export const DatesContext = createContext<{
  locale: string
  today: string
  opening: string | null
  setOpening: (id: string | null) => void
  reminders: Record<string, string>
  due?: string[]
  setReminder: (ask: ReminderAsk) => void
}>({
  locale: 'en',
  today: localDay(new Date()),
  opening: null,
  setOpening: () => {},
  reminders: {},
  setReminder: () => {},
})

export function useToday(): string {
  const [today, setToday] = useState(() => localDay(new Date()))
  useEffect(() => {
    const timer = setInterval(() => setToday(localDay(new Date())), 60_000)
    return () => clearInterval(timer)
  }, [])
  return today
}

const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return 'UTC'
  }
}

const zones = (): string[] => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return []
  }
}

export function dateItems(insert: (props: DateProps) => void, open: (id: string) => void, words: Words, query: string, today: string, locale: string) {
  const fixed = [
    { title: words.today, date: today },
    { title: words.tomorrow, date: addDays(today, 1) },
    { title: words.yesterday, date: addDays(today, -1) },
    { title: words.nextWeek, date: addDays(today, 7) },
  ]
  const q = query.trim().toLowerCase()
  const named = fixed.filter((f) => f.title.toLowerCase().includes(q))
  const found = typedDates(query, today, locale, words).filter((d) => d.time || !named.some((n) => n.date === d.date))
  const fresh = (date: string, id: string, time = ''): DateProps => ({ date, time, id, end: '', format: '', hours: '', zone: '' })
  const add = (date: string, time = '') => () => insert(fresh(date, crypto.randomUUID(), time))
  return [
    ...named.map((f) => ({ title: f.title, subtext: f.date, group: words.dates, onItemClick: add(f.date) })),
    ...found.map((d) => ({ title: dateLabel(d.date, d.time, today, locale, words), subtext: d.time ? `${d.date} ${d.time}` : d.date, group: words.dates, onItemClick: add(d.date, d.time) })),
    ...(words.pickDate.toLowerCase().includes(q)
      ? [
          {
            title: words.pickDate,
            group: words.dates,
            onItemClick: () => {
              const id = crypto.randomUUID()
              insert(fresh(today, id))
              open(id)
            },
          },
        ]
      : []),
  ]
}

type MentionItem = { title: string; subtext?: string; group: string }

export function mentionItems<P extends MentionItem, Q extends MentionItem, D extends MentionItem>(query: string, pages: P[], people: Q[], dates: D[]): (P | Q | D)[] {
  return query.trim() && dates.some((d) => d.subtext) ? [...dates, ...pages, ...people] : [...pages, ...people, ...dates]
}

export function removeDate(view: EditorView, dom: HTMLElement, id: string): boolean {
  let at = -1
  if (id) {
    view.state.doc.descendants((node, pos) => {
      if (at >= 0) return false
      if (node.type.name === 'dateMention' && node.attrs.id === id) at = pos
      return true
    })
  }
  if (at < 0) {
    try {
      const pos = view.posAtDOM(dom, 0)
      at = [pos, pos - 1].find((p) => p >= 0 && view.state.doc.nodeAt(p)?.type.name === 'dateMention') ?? -1
    } catch {
      at = -1
    }
  }
  const node = at >= 0 ? view.state.doc.nodeAt(at) : null
  if (!node) return false
  view.dispatch(view.state.tr.delete(at, at + node.nodeSize))
  return true
}

export function DateEditor({ props, anchor, change, clear, close }: { props: DateProps; anchor: HTMLElement; change: (next: Partial<DateProps>) => void; clear: () => void; close: () => void }) {
  const words = useWords()
  const { reminders, setReminder } = useContext(DatesContext)
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ top: 0, left: 0 })
  useLayoutEffect(() => {
    const at = anchor.getBoundingClientRect()
    setPlace({ top: at.bottom + 4, left: Math.max(8, Math.min(at.left, anchor.ownerDocument.documentElement.clientWidth - 268)) })
  }, [anchor])
  useEffect(() => {
    const doc = anchor.ownerDocument
    const outside = (e: Event) => {
      if (!box.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    doc.addEventListener('mousedown', outside)
    doc.addEventListener('keydown', key)
    return () => {
      doc.removeEventListener('mousedown', outside)
      doc.removeEventListener('keydown', key)
    }
  }, [anchor, close])
  const reminded = reminders[props.id] ?? ''
  const remind = (value: string, at: { date: string; time: string } = props) => {
    const mention = props.id || crypto.randomUUID()
    if (!props.id) change({ id: mention })
    setReminder({ mention, date: at.date, time: at.time, remind: value, zone: props.zone || zone() })
  }
  const setDate = (date: string) => {
    if (!date) return
    change(props.end && props.end <= date ? { date, end: addDays(date, 1) } : { date })
  }
  const setTime = (time: string) => {
    change({ time })
    if (reminded) remind(reminded, { date: props.date, time })
  }
  return createPortal(
    <div ref={box} className="date-editor" style={{ top: place.top, left: place.left }} role="dialog">
      <label>
        <span>{props.end ? words.startDate : words.date}</span>
        <input type="date" value={props.date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {props.end ? (
        <label>
          <span>{words.endDate}</span>
          <input type="date" value={props.end} min={addDays(props.date, 1)} onChange={(e) => e.target.value > props.date && change({ end: e.target.value })} />
        </label>
      ) : null}
      <label className="date-switch">
        <input type="checkbox" checked={Boolean(props.end)} onChange={(e) => change({ end: e.target.checked ? addDays(props.date, 1) : '' })} />
        <span>{words.endDate}</span>
      </label>
      <label className="date-switch">
        <input type="checkbox" checked={Boolean(props.time)} onChange={(e) => setTime(e.target.checked ? DAY_TIME : '')} />
        <span>{words.includeTime}</span>
      </label>
      {props.time ? (
        <label>
          <span>{words.time}</span>
          <input type="time" value={props.time} onChange={(e) => e.target.value && setTime(e.target.value)} />
        </label>
      ) : null}
      {props.time ? (
        <label>
          <span>{words.hours}</span>
          <select value={props.hours} onChange={(e) => change({ hours: e.target.value })}>
            <option value="">{words.format_default}</option>
            {HOURS.map((h) => (
              <option key={h} value={h}>
                {words[`hours_${h}`]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {props.time ? (
        <label>
          <span>{words.timeZone}</span>
          <select value={props.zone} onChange={(e) => change({ zone: e.target.value })}>
            <option value="">{words.zoneLocal.replace('{zone}', zone())}</option>
            {zones().map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        <span>{words.dateFormat}</span>
        <select value={props.format} onChange={(e) => change({ format: e.target.value })}>
          <option value="">{words.format_default}</option>
          {DATE_FORMATS.map((f) => (
            <option key={f} value={f}>
              {words[`format_${f}`]}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{words.remind}</span>
        <select value={reminded} onChange={(e) => remind(e.target.value)}>
          <option value="">{words.remindNone}</option>
          {REMIND_CHOICES.filter((r) => props.time || !TIMED_ONLY.has(r) || r === reminded).map((r) => (
            <option key={r} value={r}>
              {r === 'on' ? (props.time ? words.remindAt : words.remindOnDay) : words[`remind_${r}`]}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="date-clear"
        onClick={() => {
          if (reminded) remind('')
          clear()
        }}
      >
        {words.clearDate}
      </button>
    </div>,
    anchor.ownerDocument.body,
  )
}

export const DateMention = createReactInlineContentSpec(
  {
    type: 'dateMention',
    propSchema: { date: { default: '' }, time: { default: '' }, id: { default: '' }, end: { default: '' }, format: { default: '' }, hours: { default: '' }, zone: { default: '' } },
    content: 'none',
  },
  {
    render: function Render({ inlineContent, updateInlineContent, editor }) {
      const words = useWords()
      const { locale, today, opening, setOpening, reminders, due } = useContext(DatesContext)
      const props = inlineContent.props as DateProps
      const ref = useRef<HTMLSpanElement>(null)
      const [open, setOpen] = useState(false)
      useEffect(() => {
        if (opening && opening === props.id && editor.isEditable) {
          setOpen(true)
          setOpening(null)
        }
      }, [opening, props.id])
      const change = (next: Partial<DateProps>) => {
        updateInlineContent({ type: 'dateMention', props: { ...props, ...next } })
        setOpening(props.id)
      }
      return (
        <span
          ref={ref}
          className={`date-mention${reminders[props.id] ? ' reminded' : ''}${reminders[props.id] && due?.includes(props.id) ? ' due' : ''}`}
          data-date={props.date}
          onClick={() => editor.isEditable && setOpen(true)}
        >
          {reminders[props.id] ? <span aria-hidden>⏰ </span> : null}@{props.date ? rangeShown(props, today, locale, words) : ''}
          {open && ref.current ? (
            <DateEditor
              props={props}
              anchor={ref.current}
              change={change}
              clear={() => {
                setOpen(false)
                if (ref.current) removeDate(editor.prosemirrorView as EditorView, ref.current, props.id)
              }}
              close={() => setOpen(false)}
            />
          ) : null}
        </span>
      )
    },
  },
)
