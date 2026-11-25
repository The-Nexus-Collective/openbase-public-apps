import { createReactInlineContentSpec } from '@blocknote/react'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { addDays, dateLabel, datesFor, localDay } from './dates'
import { useWords, type Words } from './words'

type DateProps = { date: string; time: string; id: string }
export type ReminderAsk = { mention: string; date: string; time: string; remind: string; zone: string }

export const DatesContext = createContext<{
  locale: string
  today: string
  opening: string | null
  setOpening: (id: string | null) => void
  reminders: Record<string, string>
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

export function dateItems(insert: (props: DateProps) => void, open: (id: string) => void, words: Words, query: string, today: string, locale: string) {
  const fixed = [
    { title: words.today, date: today },
    { title: words.tomorrow, date: addDays(today, 1) },
    { title: words.yesterday, date: addDays(today, -1) },
    { title: words.nextWeek, date: addDays(today, 7) },
  ]
  const q = query.trim().toLowerCase()
  const named = fixed.filter((f) => f.title.toLowerCase().includes(q))
  const found = datesFor(query, today, locale).filter((d) => !named.some((n) => n.date === d))
  const fresh = (date: string, id: string): DateProps => ({ date, time: '', id })
  const add = (date: string) => () => insert(fresh(date, crypto.randomUUID()))
  return [
    ...named.map((f) => ({ title: f.title, subtext: f.date, group: words.dates, onItemClick: add(f.date) })),
    ...found.map((date) => ({ title: dateLabel(date, '', today, locale, words), subtext: date, group: words.dates, onItemClick: add(date) })),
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

function DateEditor({ props, anchor, change, close }: { props: DateProps; anchor: HTMLElement; change: (next: Partial<DateProps>) => void; close: () => void }) {
  const words = useWords()
  const { reminders, setReminder } = useContext(DatesContext)
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ top: 0, left: 0 })
  useLayoutEffect(() => {
    const at = anchor.getBoundingClientRect()
    setPlace({ top: at.bottom + 4, left: Math.max(8, Math.min(at.left, anchor.ownerDocument.documentElement.clientWidth - 248)) })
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
  const remind = (value: string) => {
    const mention = props.id || crypto.randomUUID()
    if (!props.id) change({ id: mention })
    setReminder({ mention, date: props.date, time: props.time, remind: value, zone: zone() })
  }
  return createPortal(
    <div ref={box} className="date-editor" style={{ top: place.top, left: place.left }} role="dialog">
      <label>
        <span>{words.date}</span>
        <input type="date" value={props.date} onChange={(e) => e.target.value && change({ date: e.target.value })} />
      </label>
      <label>
        <span>{words.time}</span>
        <input type="time" value={props.time} onChange={(e) => change({ time: e.target.value })} />
      </label>
      <label>
        <span>{words.remind}</span>
        <select value={reminders[props.id] ?? ''} onChange={(e) => remind(e.target.value)}>
          <option value="">{words.remindNone}</option>
          <option value="on">{props.time ? words.remindAt : words.remindOnDay}</option>
          <option value="before">{words.remindBefore}</option>
        </select>
      </label>
    </div>,
    anchor.ownerDocument.body,
  )
}

export const DateMention = createReactInlineContentSpec(
  {
    type: 'dateMention',
    propSchema: { date: { default: '' }, time: { default: '' }, id: { default: '' } },
    content: 'none',
  },
  {
    render: function Render({ inlineContent, updateInlineContent, editor }) {
      const words = useWords()
      const { locale, today, opening, setOpening, reminders } = useContext(DatesContext)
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
          className={`date-mention${reminders[props.id] ? ' reminded' : ''}`}
          data-date={props.date}
          onClick={() => editor.isEditable && setOpen(true)}
        >
          {reminders[props.id] ? <span aria-hidden>⏰ </span> : null}@{props.date ? dateLabel(props.date, props.time, today, locale, words) : ''}
          {open && ref.current ? <DateEditor props={props} anchor={ref.current} change={change} close={() => setOpen(false)} /> : null}
        </span>
      )
    },
  },
)
