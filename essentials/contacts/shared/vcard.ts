export type Typed = { type: string; value: string }

export type Address = { type: string; street: string; city: string; region: string; postcode: string; country: string }

/** The fields the screens edit; everything else on a card is kept as it is. */
export type Card = {
  uid: string
  prefix: string
  given: string
  middle: string
  family: string
  suffix: string
  nickname: string
  org: string
  department: string
  title: string
  emails: Typed[]
  phones: Typed[]
  addresses: Address[]
  urls: Typed[]
  /** `YYYY-MM-DD`, or `--MM-DD` without a year. */
  birthday: string
  note: string
  /** The display name as stored; rebuilt from the parts when they change. */
  fn: string
  hasPhoto: boolean
}

export const EMPTY_CARD: Card = { uid: '', prefix: '', given: '', middle: '', family: '', suffix: '', nickname: '', org: '', department: '', title: '', emails: [], phones: [], addresses: [], urls: [], birthday: '', note: '', fn: '', hasPhoto: false }

export const TYPES = ['home', 'work', 'mobile', 'main', 'fax', 'other'] as const

type Prop = { group: string; name: string; params: Map<string, string[]>; value: string; raw: string }

function unfold(text: string): string[] {
  const lines = text.replace(/\r\n|\r/g, '\n').split('\n')
  const out: string[] = []
  for (const l of lines) {
    if ((l.startsWith(' ') || l.startsWith('\t')) && out.length) out[out.length - 1] += l.slice(1)
    else if (out.length && /=$/.test(out[out.length - 1]!) && /QUOTED-PRINTABLE/i.test(out[out.length - 1]!)) out[out.length - 1] = out[out.length - 1]!.slice(0, -1) + l
    else out.push(l)
  }
  return out.filter((l) => l.length > 0)
}

function splitUnquoted(s: string, sep: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (const ch of s) {
    if (ch === '"') quoted = !quoted
    if (ch === sep && !quoted) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

function decodeQuotedPrintable(v: string): string {
  const bytes: number[] = []
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '=' && /^[0-9A-F]{2}$/i.test(v.slice(i + 1, i + 3))) {
      bytes.push(parseInt(v.slice(i + 1, i + 3), 16))
      i += 2
    } else bytes.push(v.charCodeAt(i) & 0xff)
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

function parseLine(raw: string): Prop | null {
  let colon = -1
  let quoted = false
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '"') quoted = !quoted
    if (raw[i] === ':' && !quoted) {
      colon = i
      break
    }
  }
  if (colon < 0) return null
  const head = splitUnquoted(raw.slice(0, colon), ';')
  let name = head[0]!
  let group = ''
  const dot = name.indexOf('.')
  if (dot >= 0) {
    group = name.slice(0, dot)
    name = name.slice(dot + 1)
  }
  const params = new Map<string, string[]>()
  for (const p of head.slice(1)) {
    const eq = p.indexOf('=')
    const key = (eq < 0 ? 'TYPE' : p.slice(0, eq)).toUpperCase()
    const values = (eq < 0 ? p : p.slice(eq + 1)).split(',').map((x) => x.replace(/^"|"$/g, ''))
    params.set(key, [...(params.get(key) ?? []), ...values])
  }
  let value = raw.slice(colon + 1)
  if ((params.get('ENCODING') ?? []).some((e) => /^quoted-printable$/i.test(e))) value = decodeQuotedPrintable(value)
  return { group, name: name.toUpperCase(), params, value, raw }
}

function unescape(v: string): string {
  return v.replace(/\\([nN,;:\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

function escape(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')
}

function components(v: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '\\' && i + 1 < v.length) {
      cur += v[i]! + v[i + 1]!
      i++
    } else if (v[i] === ';') {
      out.push(unescape(cur))
      cur = ''
    } else cur += v[i]
  }
  out.push(unescape(cur))
  return out
}

function typeOf(p: Prop, kind: 'email' | 'tel' | 'adr' | 'url'): string {
  const types = (p.params.get('TYPE') ?? []).map((t) => t.toLowerCase())
  if (kind === 'tel') {
    if (types.includes('cell') || types.includes('mobile') || types.includes('iphone')) return 'mobile'
    if (types.includes('fax')) return 'fax'
    if (types.includes('main')) return 'main'
  }
  if (types.includes('work')) return 'work'
  if (types.includes('home')) return 'home'
  return 'other'
}

function typeParam(type: string, kind: 'email' | 'tel' | 'adr' | 'url'): string {
  if (kind === 'tel') {
    if (type === 'mobile') return ';TYPE=CELL'
    if (type === 'fax') return ';TYPE=FAX'
    if (type === 'main') return ';TYPE=MAIN'
  }
  if (type === 'work') return ';TYPE=WORK'
  if (type === 'home') return ';TYPE=HOME'
  return kind === 'email' ? ';TYPE=INTERNET' : ''
}

/** Splits a file into its cards. */
export function splitCards(text: string): string[] {
  const out: string[] = []
  const re = /BEGIN:VCARD[\s\S]*?END:VCARD/gi
  for (let m = re.exec(text); m; m = re.exec(text)) out.push(m[0])
  return out
}

function props(text: string): Prop[] {
  return unfold(text)
    .map(parseLine)
    .filter((p): p is Prop => p !== null && p.name !== 'BEGIN' && p.name !== 'END')
}

function birthdayOf(v: string): string {
  const s = v.trim()
  let m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s)
  if (m) return m[1] === '1604' ? `--${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`
  m = /^--(\d{2})-?(\d{2})/.exec(s)
  return m ? `--${m[1]}-${m[2]}` : ''
}

export function parseCard(text: string): Card {
  const card: Card = { ...EMPTY_CARD, emails: [], phones: [], addresses: [], urls: [] }
  for (const p of props(text)) {
    const v = p.value
    switch (p.name) {
      case 'UID':
        card.uid = v.trim()
        break
      case 'FN':
        card.fn = unescape(v).trim()
        break
      case 'N': {
        const [family = '', given = '', middle = '', prefix = '', suffix = ''] = components(v)
        Object.assign(card, { family: family.trim(), given: given.trim(), middle: middle.trim(), prefix: prefix.trim(), suffix: suffix.trim() })
        break
      }
      case 'NICKNAME':
        card.nickname = unescape(v).trim()
        break
      case 'ORG': {
        const [org = '', ...rest] = components(v)
        card.org = org.trim()
        card.department = rest.filter(Boolean).join(', ').trim()
        break
      }
      case 'TITLE':
        card.title = unescape(v).trim()
        break
      case 'EMAIL':
        if (v.trim()) card.emails.push({ type: typeOf(p, 'email'), value: unescape(v).trim() })
        break
      case 'TEL':
        if (v.trim()) card.phones.push({ type: typeOf(p, 'tel'), value: unescape(v).replace(/^tel:/i, '').trim() })
        break
      case 'ADR': {
        const [, , street = '', city = '', region = '', postcode = '', country = ''] = components(v)
        if ([street, city, region, postcode, country].some((x) => x.trim())) card.addresses.push({ type: typeOf(p, 'adr'), street: street.trim(), city: city.trim(), region: region.trim(), postcode: postcode.trim(), country: country.trim() })
        break
      }
      case 'URL':
        if (v.trim()) card.urls.push({ type: typeOf(p, 'url'), value: unescape(v).trim() })
        break
      case 'BDAY':
        card.birthday = birthdayOf(v)
        break
      case 'NOTE':
        card.note = unescape(v)
        break
      case 'PHOTO':
        card.hasPhoto = true
        break
    }
  }
  if (!card.fn) card.fn = displayName(card)
  return card
}

export function displayName(c: Pick<Card, 'prefix' | 'given' | 'middle' | 'family' | 'suffix' | 'org' | 'emails' | 'phones'> & { fn?: string; nickname?: string }): string {
  const parts = [c.prefix, c.given, c.middle, c.family].map((x) => x.trim()).filter(Boolean).join(' ')
  const name = c.suffix.trim() ? `${parts}, ${c.suffix.trim()}` : parts
  return name || c.org.trim() || c.emails[0]?.value || c.phones[0]?.value || ''
}

const MANAGED = new Set(['FN', 'N', 'NICKNAME', 'ORG', 'TITLE', 'EMAIL', 'TEL', 'ADR', 'URL', 'BDAY', 'NOTE', 'UID', 'VERSION', 'PRODID', 'REV'])

function fold(line: string): string {
  const bytes = new TextEncoder().encode(line)
  if (bytes.length <= 75) return line
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length
    if (size + n > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      size = 0
    }
    cur += ch
    size += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

/**
 * Writes `card` into `existing` (or a new card): the fields the screens edit
 * are replaced, every other property (photo, custom fields of other
 * programs) stays as it was.
 */
export function writeCard(card: Card, existing?: string): string {
  const kept = existing ? props(existing).filter((p) => !MANAGED.has(p.name) && !(p.group && /^X-ABLABEL$/i.test(p.name) && groupUsedByManaged(existing, p.group))) : []
  const version = existing ? (props(existing).find((p) => p.name === 'VERSION')?.value.trim() ?? '3.0') : '3.0'
  const v4 = version.startsWith('4')
  const fn = displayName(card) || card.fn || '(?)'
  const lines = ['BEGIN:VCARD', `VERSION:${v4 ? '4.0' : '3.0'}`, 'PRODID:-//OpenBase.one//Kontakte//DE', `UID:${card.uid}`, `FN:${escape(fn)}`]
  lines.push(`N:${[card.family, card.given, card.middle, card.prefix, card.suffix].map((x) => escape(x.trim())).join(';')}`)
  if (card.nickname.trim()) lines.push(`NICKNAME:${escape(card.nickname.trim())}`)
  if (card.org.trim() || card.department.trim()) lines.push(`ORG:${escape(card.org.trim())}${card.department.trim() ? `;${escape(card.department.trim())}` : ''}`)
  if (card.title.trim()) lines.push(`TITLE:${escape(card.title.trim())}`)
  card.emails.filter((e) => e.value.trim()).forEach((e, i) => lines.push(`EMAIL${emailParams(e.type, i === 0, v4)}:${e.value.trim()}`))
  card.phones.filter((p) => p.value.trim()).forEach((p) => lines.push(`TEL${typeParam(p.type, 'tel')}:${escape(p.value.trim())}`))
  card.addresses
    .filter((a) => [a.street, a.city, a.region, a.postcode, a.country].some((x) => x.trim()))
    .forEach((a) => lines.push(`ADR${typeParam(a.type, 'adr')}:;;${[a.street, a.city, a.region, a.postcode, a.country].map((x) => escape(x.trim())).join(';')}`))
  card.urls.filter((u) => u.value.trim()).forEach((u) => lines.push(`URL${typeParam(u.type, 'url')}:${u.value.trim()}`))
  if (card.birthday) lines.push(birthdayLine(card.birthday, v4))
  if (card.note.trim()) lines.push(`NOTE:${escape(card.note)}`)
  for (const p of kept) lines.push(p.raw)
  lines.push(`REV:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`)
  lines.push('END:VCARD')
  return lines.map(fold).join('\r\n') + '\r\n'
}

function emailParams(type: string, preferred: boolean, v4: boolean): string {
  const t = type === 'work' ? 'WORK' : type === 'home' ? 'HOME' : ''
  if (v4) return `${t ? `;TYPE=${t.toLowerCase()}` : ''}${preferred ? ';PREF=1' : ''}`
  return `;TYPE=${['INTERNET', t, preferred ? 'PREF' : ''].filter(Boolean).join(',')}`
}

function birthdayLine(day: string, v4: boolean): string {
  if (!day.startsWith('--')) return v4 ? `BDAY:${day.replace(/-/g, '')}` : `BDAY;VALUE=date:${day}`
  const md = day.slice(2).replace('-', '')
  return v4 ? `BDAY:--${md}` : `BDAY;X-APPLE-OMIT-YEAR=1604:1604-${day.slice(2)}`
}

function groupUsedByManaged(text: string, group: string): boolean {
  return props(text).some((p) => p.group === group && MANAGED.has(p.name))
}

const digits = (s: string) => s.replace(/[^\d+]/g, '').replace(/^00/, '+')

/** Keys under which two cards may be the same person. */
export function identityKeys(c: { name: string; emails: { value: string }[]; phones: { value: string }[] }): string[] {
  const keys: string[] = []
  for (const e of c.emails) if (e.value.trim()) keys.push(`e:${e.value.trim().toLowerCase()}`)
  for (const p of c.phones) {
    const d = digits(p.value)
    if (d.replace(/\D/g, '').length >= 6) keys.push(`p:${d.replace(/^\+49/, '0')}`)
  }
  const n = c.name.trim().toLowerCase().replace(/\s+/g, ' ')
  if (n.includes(' ')) keys.push(`n:${n}`)
  return keys
}

/** One card from several: the first wins for single fields, lists are joined without repeats. */
export function mergeCards(cards: Card[]): Card {
  const [first, ...rest] = cards
  if (!first) return { ...EMPTY_CARD }
  const out: Card = { ...first, emails: [...first.emails], phones: [...first.phones], addresses: [...first.addresses], urls: [...first.urls] }
  for (const c of rest) {
    for (const k of ['prefix', 'given', 'middle', 'family', 'suffix', 'nickname', 'org', 'department', 'title', 'birthday'] as const) if (!out[k].trim() && c[k].trim()) out[k] = c[k]
    for (const e of c.emails) if (!out.emails.some((x) => x.value.toLowerCase() === e.value.toLowerCase())) out.emails.push(e)
    for (const p of c.phones) if (!out.phones.some((x) => digits(x.value) === digits(p.value))) out.phones.push(p)
    for (const a of c.addresses) if (!out.addresses.some((x) => x.street === a.street && x.city === a.city && x.postcode === a.postcode)) out.addresses.push(a)
    for (const u of c.urls) if (!out.urls.some((x) => x.value === u.value)) out.urls.push(u)
    if (c.note.trim() && !out.note.includes(c.note.trim())) out.note = out.note.trim() ? `${out.note.trim()}\n\n${c.note.trim()}` : c.note.trim()
    out.hasPhoto = out.hasPhoto || c.hasPhoto
  }
  out.fn = displayName(out)
  return out
}
