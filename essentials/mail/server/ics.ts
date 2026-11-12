export type ParsedInvite = {
  method: string
  uid: string
  summary: string
  start: string | null
  end: string | null
  allDay: boolean
  location: string
  organizer: string | null
  status: string | null
}

function unfold(ics: string): string[] {
  return ics.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n')
}

function unescape(value: string): string {
  return value.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1')
}

function toIso(value: string, params: string): { iso: string; allDay: boolean } | null {
  const date = value.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (date || /VALUE=DATE(?!-)/i.test(params)) {
    const d = date ?? value.match(/^(\d{4})(\d{2})(\d{2})/)
    return d ? { iso: `${d[1]}-${d[2]}-${d[3]}`, allDay: true } : null
  }
  const t = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/)
  if (!t) return null
  const local = `${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}`
  return { iso: t[7] ? `${local}Z` : local, allDay: false }
}

/** The first VEVENT of an iMIP message, enough to show and answer it. */
export function parseInvite(ics: string): ParsedInvite | null {
  const lines = unfold(ics)
  let method = 'PUBLISH'
  let inEvent = false
  const ev: Partial<ParsedInvite> = {}
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const head = line.slice(0, colon)
    const value = line.slice(colon + 1)
    const [name = '', ...rest] = head.split(';')
    const params = rest.join(';')
    const key = name.toUpperCase()
    if (key === 'METHOD' && !inEvent) method = value.trim().toUpperCase()
    if (key === 'BEGIN' && value.trim().toUpperCase() === 'VEVENT') inEvent = true
    else if (key === 'END' && value.trim().toUpperCase() === 'VEVENT') break
    if (!inEvent) continue
    if (key === 'UID') ev.uid = value.trim()
    else if (key === 'SUMMARY') ev.summary = unescape(value)
    else if (key === 'LOCATION') ev.location = unescape(value)
    else if (key === 'STATUS') ev.status = value.trim().toUpperCase()
    else if (key === 'ORGANIZER') ev.organizer = value.replace(/^mailto:/i, '').trim().toLowerCase()
    else if (key === 'DTSTART') {
      const t = toIso(value.trim(), params)
      if (t) {
        ev.start = t.iso
        ev.allDay = t.allDay
      }
    } else if (key === 'DTEND') {
      const t = toIso(value.trim(), params)
      if (t) ev.end = t.iso
    }
  }
  if (!ev.uid) return null
  return {
    method,
    uid: ev.uid,
    summary: ev.summary ?? '',
    start: ev.start ?? null,
    end: ev.end ?? null,
    allDay: ev.allDay ?? false,
    location: ev.location ?? '',
    organizer: ev.organizer ?? null,
    status: ev.status ?? null,
  }
}
