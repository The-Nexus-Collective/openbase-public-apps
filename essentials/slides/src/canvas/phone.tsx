import { useEffect, useState, type ReactNode } from 'react'
import './phone.css'

const QUERY = '(max-width: 640px)'

/** A phone-sized canvas: the app on a phone, or a window as narrow as one. */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(QUERY).matches)
  useEffect(() => {
    const media = window.matchMedia(QUERY)
    const update = () => setPhone(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return phone
}

const WORDS = {
  en: { edit: 'Edit', done: 'Done' },
  de: { edit: 'Bearbeiten', done: 'Fertig' },
  pl: { edit: 'Edytuj', done: 'Gotowe' },
  nb: { edit: 'Rediger', done: 'Ferdig' },
}

function words(locale: string) {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return WORDS[(lang === 'no' || lang === 'nn' ? 'nb' : lang) as keyof typeof WORDS] ?? WORDS.en
}

/**
 * Reading and editing on a phone, as in Google's office apps: the file opens
 * to read, the pencil starts editing, and Done (at the top, where the keyboard
 * never covers it) stores the changes and goes back to reading.
 */
export function PhoneFrame({ editing, writable, busy, locale, onEdit, onDone, children }: { editing: boolean; writable: boolean; busy: boolean; locale: string; onEdit: () => void; onDone: () => void; children: ReactNode }) {
  const w = words(locale)
  return (
    <div className="ob-phone">
      {editing ? (
        <div className="ob-phone-bar">
          <button type="button" className="ob-phone-done" onClick={onDone} disabled={busy}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            {w.done}
          </button>
        </div>
      ) : null}
      <div className="ob-phone-body">{children}</div>
      {!editing && writable ? (
        <button type="button" className="ob-phone-fab" aria-label={w.edit} title={w.edit} onClick={onEdit}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 20h4L19 9l-4-4L4 16v4z" />
            <path d="M13.5 6.5l4 4" />
          </svg>
        </button>
      ) : null}
    </div>
  )
}
