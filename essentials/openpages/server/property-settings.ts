import { OpenBaseError } from '@openbase/app-sdk/server'
import { CURRENCIES, DATE_FORMATS, DATE_REMINDS, NUMBER_SHOWS, OPTION_SORTS, ROW_COLORS, type DatabaseProperty, type DatabaseSchema, type PropertySettings, type SelectChoice } from '../openbase.app'
import { continueLater, pageById, spend, stepBudget, type Ctx, type Step } from './engine'
import { databaseById, rowValues, schemaOf, valuesOf, withSchema, zoneOf, type RowValues } from './database'
import { dueAt } from './reminders'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const DECIMALS_MAX = 8
const DIVIDE_MAX = 1e12
const NOTIFY_MAX = 20
const ROWS_PAGE = 500
const DAY_MS = 86_400_000
const REMIND_KEYS = ['remind', 'remindAt', 'timeZone'] as const

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

const NUMBER_KEYS = ['decimals', 'commas', 'currency', 'show', 'divideBy', 'color'] as const
const KEYS: Record<string, readonly (keyof PropertySettings)[]> = {
  number: NUMBER_KEYS,
  formula: NUMBER_KEYS,
  rollup: NUMBER_KEYS,
  select: ['optionSort'],
  multi: ['optionSort'],
  status: ['checkbox', 'defaultOption'],
  date: ['includeTime', 'dateFormat', 'hour12', 'timeZone', 'remind', 'remindAt'],
  person: ['limitOne', 'notify'],
  url: ['fullUrl'],
  relation: ['limitOne', 'shows'],
}
const SHOWS_MAX = 5

const oneOf = <T extends string>(list: readonly T[], v: unknown, key: string): T => {
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) throw invalid(`${key} is one of ${list.join(', ')}`, [key])
  return v as T
}
const flag = (v: unknown, key: string): boolean => {
  if (typeof v !== 'boolean') throw invalid(`${key} is true or false`, [key])
  return v
}

export function settingKeys(type: string): readonly (keyof PropertySettings)[] {
  return KEYS[type] ?? []
}

export function cleanSettings(prop: DatabaseProperty, raw: unknown): PropertySettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('settings is an object of the settings to change', ['settings'])
  const allowed = settingKeys(prop.type)
  const next: Record<string, unknown> = Object.fromEntries(Object.entries(prop.settings ?? {}).filter(([k]) => (allowed as readonly string[]).includes(k)))
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(allowed as readonly string[]).includes(key)) throw invalid(`A ${prop.type} property has no setting ${key}`, [key])
    if (v === null) {
      delete next[key]
      continue
    }
    switch (key as keyof PropertySettings) {
      case 'decimals':
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > DECIMALS_MAX) throw invalid(`decimals is a whole number from 0 to ${DECIMALS_MAX}`, [key])
        next[key] = v
        break
      case 'divideBy':
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > DIVIDE_MAX) throw invalid('divideBy is a number above 0', [key])
        next[key] = v
        break
      case 'currency':
        next[key] = oneOf(CURRENCIES, v, key)
        break
      case 'show':
        next[key] = oneOf(NUMBER_SHOWS, v, key)
        break
      case 'color':
        next[key] = oneOf(ROW_COLORS, v, key)
        break
      case 'optionSort':
        next[key] = oneOf(OPTION_SORTS, v, key)
        break
      case 'dateFormat':
        next[key] = oneOf(DATE_FORMATS, v, key)
        break
      case 'remind':
        next[key] = oneOf(DATE_REMINDS, v, key)
        break
      case 'remindAt':
        if (typeof v !== 'string' || !TIME.test(v)) throw invalid('remindAt is a time as HH:MM', [key])
        next[key] = v
        break
      case 'timeZone':
        if (!zoneOf(v)) throw invalid('timeZone is a time zone such as Europe/Berlin', [key])
        next[key] = v
        break
      case 'shows':
        if (!Array.isArray(v) || v.length > SHOWS_MAX || v.some((id) => typeof id !== 'string' || !id || id.length > 20)) throw invalid(`shows is a list of up to ${SHOWS_MAX} properties of the linked database`, [key])
        next[key] = [...new Set(v as string[])]
        break
      case 'defaultOption':
        if (typeof v !== 'string' || !(prop.options ?? []).some((o) => o.id === v)) throw invalid('defaultOption is an option of the property', [key])
        next[key] = v
        break
      default:
        next[key] = flag(v, key)
    }
  }
  return next as PropertySettings
}

export function sortedOptions(options: SelectChoice[], sort: PropertySettings['optionSort']): SelectChoice[] {
  if (!sort || sort === 'manual') return options
  const by = [...options].sort((a, b) => a.label.localeCompare(b.label))
  return sort === 'reverse' ? by.reverse() : by
}

export async function setPropertySettings(ctx: Ctx, input: { database: string; property: string; settings: unknown }): Promise<DatabaseProperty> {
  return withSchema(ctx, input.database, ({ schema }) => {
    const before = schema.properties.find((p) => p.id === input.property)
    if (!before) throw new OpenBaseError(404, 'not_found', 'Property not found')
    const settings = cleanSettings(before, input.settings)
    const next: DatabaseProperty = { ...before }
    if (Object.keys(settings).length) next.settings = settings
    else delete next.settings
    if (next.options && (next.type === 'select' || next.type === 'multi')) next.options = sortedOptions(next.options, settings.optionSort)
    return { schema: { ...schema, properties: schema.properties.map((p) => (p.id === before.id ? next : p)) }, result: { before, next } }
  }).then(async ({ before, next }) => {
    if (next.type === 'date' && next.settings?.remind && REMIND_KEYS.some((k) => before.settings?.[k] !== next.settings?.[k])) await remindRows(ctx, { database: input.database, property: next.id, after: null, seen: [] })
    return next
  })
}

export type Reminding = { database: string; property: string; after: string | null; seen: string[] }

export async function remindRows(ctx: Ctx, work: Reminding, step: Step = stepBudget(ctx), now = Date.now()): Promise<boolean> {
  const db = await ctx.db.collection('pages').get(work.database)
  if (!db || db.kind !== 'database' || db.status !== 'active') return true
  const schema = schemaOf(db)
  const prop = schema.properties.find((p) => p.id === work.property)
  if (!prop || prop.type !== 'date' || !prop.slot || !prop.settings?.remind) return true
  const from = new Date(now - DAY_MS).toISOString().slice(0, 10)
  let after = work.after
  let seen = work.seen
  for (;;) {
    const limit = ROWS_PAGE + seen.length
    const batch = await ctx.db.collection('cells').list({ where: { database: db.id, status: 'active', [prop.slot]: { gte: from }, ...(after ? { createdAt: { gte: after } } : {}) } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit })
    const fresh = batch.filter((c) => !(c.createdAt === after && seen.includes(c.id)))
    for (const c of fresh) {
      seen = c.createdAt === after ? [...seen, c.id] : [c.id]
      after = c.createdAt
      const value = datedOf(valuesOf(schema, c)[prop.id])
      const at = value ? remindAt(prop, value) : null
      if (!value || at === null || at <= now) continue
      await ctx.timers.set({ trigger: 'remind', key: remindKey(c.page, prop.id, value), at: new Date(at), data: { cell: { row: c.page, property: prop.id, start: value.start, time: value.time ?? '' } } })
      if (!spend(step)) {
        await continueLater(ctx, `remindRows:${db.id}:${prop.id}`, { reminding: { ...work, after, seen } })
        return false
      }
    }
    if (batch.length < limit) return true
  }
}

export function defaultValues(schema: DatabaseSchema, given: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(schema.properties.filter((p) => p.type === 'status' && p.settings?.defaultOption && !(p.id in given) && (p.options ?? []).some((o) => o.id === p.settings!.defaultOption)).map((p) => [p.id, p.settings!.defaultOption]))
}

export function limitedPeople(prop: DatabaseProperty, ids: unknown[]): void {
  if (prop.settings?.limitOne && ids.length > 1) throw invalid(`${prop.name} takes one ${prop.type === 'relation' ? 'page' : 'person'}`, [prop.id])
}

type Dated = { start: string; time?: string } | null
const datedOf = (v: unknown): Dated => (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { start?: unknown }).start === 'string' ? (v as Dated) : null)
const peopleOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const NOTICE: Record<string, (prop: string, title: string) => string> = {
  en: (prop, title) => `${prop}: you were added to ${title}`,
  de: (prop, title) => `${prop}: Sie wurden zu ${title} hinzugefügt`,
  nb: (prop, title) => `${prop}: du ble lagt til i ${title}`,
  pl: (prop, title) => `${prop}: dodano Cię do ${title}`,
}
const REMINDER: Record<string, (prop: string, title: string) => string> = {
  en: (prop, title) => `Reminder: ${prop} of ${title}`,
  de: (prop, title) => `Erinnerung: ${prop} von ${title}`,
  nb: (prop, title) => `Påminnelse: ${prop} for ${title}`,
  pl: (prop, title) => `Przypomnienie: ${prop} w ${title}`,
}

export function remindKey(row: string, property: string, value: { start: string; time?: string }): string {
  return `cellRemind:${row}:${property}:${value.start}:${value.time ?? ''}`
}

export function remindAt(prop: DatabaseProperty, value: { start: string; time?: string }): number | null {
  if (!prop.settings?.remind) return null
  return dueAt({ date: value.start, time: value.time ?? prop.settings.remindAt ?? '', remind: prop.settings.remind, zone: prop.settings.timeZone ?? 'UTC' })
}

export async function afterValues(ctx: Ctx, schema: DatabaseSchema, row: { id: string; title: string }, before: RowValues | null, after: RowValues, now = Date.now()): Promise<void> {
  for (const prop of schema.properties) {
    if (prop.type === 'person' && prop.settings?.notify) {
      const had = new Set(peopleOf(before?.[prop.id]))
      const added = peopleOf(after[prop.id]).filter((id) => !had.has(id) && id !== ctx.user.id).slice(0, NOTIFY_MAX)
      if (!added.length) continue
      const title = row.title || '…'
      await ctx.notify({
        to: added,
        record: { collection: 'pages', id: row.id },
        title: NOTICE.en!(prop.name, title).slice(0, 200),
        path: `/pages/${row.id}`,
        key: `assigned:${row.id}:${prop.id}:${added.join(',')}:${now}`,
        group: `page:${row.id}`,
        translations: Object.fromEntries(['de', 'nb', 'pl'].map((l) => [l, { title: NOTICE[l]!(prop.name, title).slice(0, 200) }])),
      })
    }
    if (prop.type === 'date' && prop.settings?.remind) {
      const value = datedOf(after[prop.id])
      const was = datedOf(before?.[prop.id])
      if (!value || (was && was.start === value.start && was.time === value.time)) continue
      const at = remindAt(prop, value)
      if (at === null || at <= now) continue
      await ctx.timers.set({ trigger: 'remind', key: remindKey(row.id, prop.id, value), at: new Date(at), data: { cell: { row: row.id, property: prop.id, start: value.start, time: value.time ?? '' } } })
    }
  }
}

export async function remindCell(ctx: Ctx, work: { row: string; property: string; start: string; time: string }): Promise<string[]> {
  const page = await pageById(ctx, work.row)
  if (!page || page.status !== 'active' || page.kind !== 'row' || !page.parent) return []
  const { schema } = await databaseById(ctx, page.parent)
  const found = { schema, values: await rowValues(ctx, schema, page), title: page.title }
  const prop = found?.schema.properties.find((p) => p.id === work.property)
  const value = datedOf(found?.values[work.property])
  if (!prop?.settings?.remind || !value || value.start !== work.start || (value.time ?? '') !== work.time) return []
  const people = found.schema.properties.filter((p) => p.type === 'person').flatMap((p) => peopleOf(found.values[p.id]))
  const to = [...new Set(people.length ? people : [ctx.user.id])].slice(0, NOTIFY_MAX)
  const when = `${value.start}${value.time ? ` ${value.time}` : ''}`
  await ctx.notify({
    to,
    record: { collection: 'pages', id: page.id },
    title: REMINDER.en!(prop.name, found.title || '…').slice(0, 200),
    body: when,
    path: `/pages/${page.id}`,
    key: remindKey(page.id, prop.id, value),
    group: `page:${page.id}`,
    translations: Object.fromEntries(['de', 'nb', 'pl'].map((l) => [l, { title: REMINDER[l]!(prop.name, found.title || '…').slice(0, 200), body: when }])),
  })
  return to
}
