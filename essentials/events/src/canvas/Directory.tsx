import { useEffect, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { THEMES, type Theme } from '../../shared/starter'
import type { UiStrings } from '../i18n'
import { covers, icons } from './art'
import './directory.css'

type Labels = UiStrings['experience']
export type PickerProps = { labels: Labels; selected: Theme }
export type DirectoryProps = {
  title: string
  locale: string
  labels: Labels
  home: UiStrings['home']
  visitor: boolean
  loading: string | null
  organizer: boolean
  events: Array<{
    id: string
    title: string
    venue: string
    tagline: string
    date: string
    weekday: string
    time: string
    theme: Theme
    cover?: string
    upcoming: boolean
    published: boolean
    closed: boolean
  }>
}
export type DirectoryMessage = { type: 'create' } | { type: 'open'; id: string }

function Icon({ name }: { name: keyof typeof icons }) {
  return <i aria-hidden="true" style={{ maskImage: 'url("' + icons[name] + '")' }} />
}

export function Themes({ props, emit, context }: CanvasComponentProps<PickerProps, Theme>) {
  if (!props) return null
  return (
    <div className="theme-grid" data-mode={context.theme} role="group" aria-label={props.labels.themes}>
      {THEMES.map((name) => (
        <button type="button" key={name} aria-pressed={props.selected === name} onClick={() => emit(name)}>
          <img alt="" src={covers[name]} />
          {props.selected === name && (
            <span>
              <Icon name="check" />
            </span>
          )}
          {props.labels[name]}
        </button>
      ))}
    </div>
  )
}

type DirectoryCanvas = CanvasComponentProps<DirectoryProps, DirectoryMessage>

function Poster({
  event,
  files,
  readFile,
  visitor,
}: Pick<DirectoryCanvas, 'files' | 'readFile'> & { event: DirectoryProps['events'][number]; visitor: boolean }) {
  const ref = useRef<HTMLImageElement>(null)
  const [src, setSrc] = useState('')
  const file = files.find((f) => f.id === event.cover)
  useEffect(() => {
    const node = ref.current
    if (!node || !file) return
    let cancelled = false
    let url = ''
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        readFile(file)
          .then((blob) => {
            if (cancelled) return
            url = URL.createObjectURL(blob)
            setSrc(url)
          })
          .catch(() => setSrc(''))
      },
      { rootMargin: '200px' },
    )
    observer.observe(node)
    return () => {
      cancelled = true
      observer.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [file?.id, readFile])
  const fallback = covers[event.theme]
  return (
    <img
      alt=""
      ref={ref}
      loading="lazy"
      src={visitor && event.cover ? 'api/_files/' + encodeURIComponent(event.cover) : src || fallback}
      onError={(e) => {
        if (e.currentTarget.getAttribute('src') !== fallback) e.currentTarget.src = fallback
      }}
    />
  )
}

export function Directory({ props, emit, context, files, readFile }: DirectoryCanvas) {
  const [selectedTab, setTab] = useState<'upcoming' | 'drafts' | 'past'>()
  const [query, setQuery] = useState('')
  if (!props) return null
  const { labels, home, title, visitor, organizer, events, locale, loading } = props
  const tab = selectedTab ?? (events.length && !events.some((e) => e.upcoming) ? 'past' : 'upcoming')
  const tabs = { upcoming: home.upcoming, drafts: labels.drafts, past: home.past }
  const matches = (e: (typeof events)[number]) => visitor || (tab === 'drafts' ? !e.published : tab === 'upcoming' ? e.upcoming : !e.upcoming)
  const term = query.trim().toLocaleLowerCase(locale)
  const rows = events.filter((e) => matches(e) && [e.title, e.venue, e.tagline].some((s) => s.toLocaleLowerCase(locale).includes(term)))
  if (tab === 'past') rows.reverse()
  return (
    <main className="directory" data-mode={context.theme} data-visitor={visitor}>
      <div className="agenda">
        <header>
          <h1>{title}</h1>
          {organizer && (
            <button className="create" onClick={() => emit({ type: 'create' })}>
              <Icon name="plus" />
              {home.newEvent}
            </button>
          )}
        </header>
        {!!events.length && (
          <div className="toolbar">
            {!visitor && (
              <div className="filters" role="group" aria-label={title}>
                {(Object.keys(tabs) as Array<keyof typeof tabs>).map((key) => (
                  <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
                    {tabs[key]}
                  </button>
                ))}
              </div>
            )}
            <label>
              <Icon name="search" />
              <input type="search" value={query} aria-label={labels.search} placeholder={labels.search} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
        )}
        {loading ? (
          <p role="status">{loading}</p>
        ) : rows.length ? (
          <ol>
            {rows.map((event, index) => {
              const sameDay = !visitor && rows[index - 1]?.date === event.date
              return (
                <li key={event.id}>
                  <div className="day" aria-hidden={sameDay}>
                    {!sameDay && (
                      <>
                        <strong>{event.date}</strong>
                        <span>{event.weekday}</span>
                      </>
                    )}
                  </div>
                  <button className="listing" onClick={() => emit({ type: 'open', id: event.id })}>
                    <span className="body">
                      <span className="time">{event.time}</span>
                      <strong>{event.title}</strong>
                      {event.venue && (
                        <span className="location">
                          <Icon name="pin" />
                          {event.venue}
                        </span>
                      )}
                      {visitor && event.tagline && <span className="subtitle">{event.tagline}</span>}
                      {(!visitor || event.closed) && (
                        <span className="status" data-active={event.published && !event.closed}>
                          {!event.published ? home.draft : event.closed ? labels.closed : home.live}
                        </span>
                      )}
                    </span>
                    <Poster key={event.cover} event={event} files={files} readFile={readFile} visitor={visitor} />
                  </button>
                </li>
              )
            })}
          </ol>
        ) : (
          <div className="blank">
            <div>
              {THEMES.slice(0, 3).map((theme) => (
                <img alt="" src={covers[theme]} key={theme} />
              ))}
            </div>
            <h2>{events.length ? labels.noResults : visitor ? home.visitorsEmpty : home.empty}</h2>
            {!events.length && organizer && <p>{home.emptyText}</p>}
            {(term || tab !== 'upcoming') && (
              <button
                onClick={() => {
                  setTab(undefined)
                  setQuery('')
                }}
              >
                {labels.reset}
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  )
}
