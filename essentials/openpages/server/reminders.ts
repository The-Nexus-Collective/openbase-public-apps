import type { RecordOf } from '@openbase/app-sdk'
import type { reminders } from '../openbase.app'
import { dateMention, isDay, isTime, MINUTES_BEFORE, REMINDS } from '../shared/blocks/dates'
import type { Block, Inline } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { isConflict, notFound, pageById, refused, type Ctx, type PageState } from './engine'

const PERSON_MAX = 200
const BATCH = 500
const DAY_TIME = '09:00'
const UNSEEN_MS = 10 * 60_000
const ZONE = /^[A-Za-z0-9_+/-]{1,64}$/
const MENTION = /^[A-Za-z0-9_-]{1,40}$/
const DAYS_BEFORE: Record<string, number> = { on: 0, before: 1, before2: 2, before7: 7 }
const OTHERS_MAX = 10

type Row = RecordOf<typeof reminders>
type Mentioned = { date: string; time: string; zone: string; block: string; people: string[] }
export type Reminder = { mention: string; remind: string; at: string; due: boolean; by: string | null }

function instant(day: string, time: string, zone: string): number | null {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const [h, min] = time.split(':').map(Number) as [number, number]
  const wall = Date.UTC(y, m - 1, d, h, min)
  try {
    const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    const offset = (at: number) => {
      const p = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, part.value]))
      return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) - at
    }
    return wall - offset(wall - offset(wall))
  } catch {
    return null
  }
}

export function dueAt(when: { date: string; time?: string; remind?: string; zone?: string }): number | null {
  const time = when.time || DAY_TIME
  const zone = when.zone || 'UTC'
  const minutes = MINUTES_BEFORE[when.remind ?? '']
  if (minutes !== undefined) {
    const at = instant(when.date, time, zone)
    return at === null ? null : at - minutes * 60_000
  }
  const early = DAYS_BEFORE[when.remind ?? '']
  if (early === undefined) return null
  if (!early) return instant(when.date, time, zone)
  const [y, m, d] = when.date.split('-').map(Number) as [number, number, number]
  return instant(new Date(Date.UTC(y, m - 1, d - early)).toISOString().slice(0, 10), time, zone)
}

const iso = (at: number) => new Date(at).toISOString()

function mentionsIn(blocks: Block[]): Map<string, Mentioned> {
  const out = new Map<string, Mentioned>()
  const walk = (list: Block[]) => {
    for (const b of list) {
      const nodes: Inline[] = !b.content ? [] : Array.isArray(b.content) ? b.content : b.content.rows.flatMap((r) => r.cells.flatMap((c) => c.content))
      const people = [...new Set(nodes.flatMap((n) => (n.type === 'personMention' && typeof n.props.id === 'string' ? [n.props.id] : [])))].slice(0, OTHERS_MAX)
      for (const node of nodes) {
        const props = node.type === 'dateMention' ? dateMention(node.props)?.props : null
        if (props?.id && !out.has(props.id)) out.set(props.id, { date: props.date, time: props.time ?? '', zone: props.zone ?? '', block: b.id, people })
      }
      walk(b.children)
    }
  }
  walk(blocks)
  return out
}

async function arm(ctx: Ctx, row: Row, fields: Partial<Pick<Row, 'date' | 'time' | 'block' | 'seen' | 'done'>>, at: number): Promise<void> {
  const timer = `remind:${row.page}:${row.mention}:${row.id}:${row.version}`
  await ctx.timers.set({ trigger: 'remind', key: timer, at: new Date(at), data: { reminder: row.id, timer } })
  try {
    await ctx.db.collection('reminders').update(row.id, { ...fields, done: false, at: iso(at), timer }, { expectedVersion: row.version })
  } catch (err) {
    const current = isConflict(err) ? await ctx.db.collection('reminders').get(row.id).catch(() => null) : null
    if (current?.timer !== timer) await ctx.timers.cancel({ trigger: 'remind', key: timer })
    throw err
  }
  if (row.timer) await ctx.timers.cancel({ trigger: 'remind', key: row.timer })
}

async function drop(ctx: Ctx, row: Row): Promise<void> {
  if (row.timer) await ctx.timers.cancel({ trigger: 'remind', key: row.timer })
  await ctx.db.collection('reminders').delete(row.id)
}

async function onPage(ctx: Ctx, page: string | { in: string[] }): Promise<Row[]> {
  const out: Row[] = []
  for (let offset = 0; ; offset += BATCH) {
    const rows = await ctx.db.collection('reminders').list({ where: { page }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: BATCH, offset })
    out.push(...rows)
    if (rows.length < BATCH) return out
  }
}

export async function dropReminders(ctx: Ctx, pageId: string | { in: string[] }): Promise<void> {
  for (const row of await onPage(ctx, pageId)) await drop(ctx, row)
}

export async function remindersOf(ctx: Ctx, pageId: string): Promise<{ reminders: Reminder[] }> {
  const [page, rows] = await Promise.all([pageById(ctx, pageId), ctx.db.collection('reminders').list({ where: { page: pageId, person: ctx.user.id }, limit: PERSON_MAX })])
  if (!page) throw notFound('Page')
  const now = Date.now()
  return { reminders: rows.map((r) => ({ mention: r.mention, remind: r.remind, at: r.at, due: r.done === true || Date.parse(r.at) <= now, by: r.by ?? null })) }
}

export async function setReminder(
  ctx: Ctx,
  input: { page: string; mention: string; date: string; time?: string | null; remind?: string | null; zone?: string | null },
  now = Date.now(),
): Promise<{ reminder: Reminder | null }> {
  const page = await pageById(ctx, input.page)
  if (!page) throw notFound('Page')
  if (!MENTION.test(input.mention)) throw refused('bad_mention', 'The date mention has no id')
  const col = ctx.db.collection('reminders')
  const mine = (await col.list({ where: { page: page.id, mention: input.mention, person: ctx.user.id }, limit: 1 }))[0] ?? null
  const remind = input.remind ?? ''
  if (!remind) {
    if (mine) await drop(ctx, mine)
    return { reminder: null }
  }
  const time = input.time ?? ''
  const zone = input.zone && ZONE.test(input.zone) ? input.zone : 'UTC'
  if (!(REMINDS as readonly string[]).includes(remind) || !isDay(input.date) || (time && !isTime(time))) throw refused('bad_reminder', 'Pick a date, a time and when to be reminded')
  const at = dueAt({ date: input.date, time, remind, zone })
  if (at === null) throw refused('bad_reminder', 'Pick a date, a time and when to be reminded')
  if (at <= now) throw refused('past_reminder', 'That reminder would be in the past')
  let row = mine
  if (row) row = await col.update(row.id, { remind, zone, by: null })
  else {
    if ((await col.list({ where: { person: ctx.user.id }, limit: PERSON_MAX })).length >= PERSON_MAX) throw refused('too_many_reminders', `You have ${PERSON_MAX} reminders waiting; remove some to set another`)
    row = await col.insert({ page: page.id, mention: input.mention, person: ctx.user.id, remind, zone, date: input.date, time, at: iso(at), block: '', seen: false, timer: '' }).catch(async (err) => {
      if (!isConflict(err)) throw err
      const again = (await col.list({ where: { page: page.id, mention: input.mention, person: ctx.user.id }, limit: 1 }))[0]
      if (!again) throw err
      return col.update(again.id, { remind, zone })
    })
  }
  if (page.status === 'active') {
    await arm(ctx, row, { date: input.date, time }, at)
    await ctx.timers.set({ trigger: 'extract', key: `reminders:${page.id}`, at: new Date(now), data: { page: page.id, reminders: true } })
  } else await col.update(row.id, { date: input.date, time, at: iso(at), done: false })
  return { reminder: { mention: row.mention, remind, at: iso(at), due: false, by: null } }
}

export async function syncReminders(ctx: Ctx, page: PageState, now = Date.now()): Promise<boolean> {
  const col = ctx.db.collection('reminders')
  const rows = await onPage(ctx, page.id)
  if (!rows.length) return true
  if (page.status !== 'active') {
    for (const row of rows) {
      if (!row.timer) continue
      await ctx.timers.cancel({ trigger: 'remind', key: row.timer })
      await col.update(row.id, { timer: '' })
    }
    return true
  }
  const envelope = page.content ? await readEnvelope(ctx.files, page.content.id) : null
  if (page.content && !envelope) return false
  const mentioned = envelope ? mentionsIn(envelope.blocks) : new Map<string, Mentioned>()
  const own = rows.filter((r) => !r.by)
  for (const row of rows) {
    const found = mentioned.get(row.mention)
    if (!found) {
      if (row.seen || row.by || row.done || Date.parse(row.createdAt) < now - UNSEEN_MS) await drop(ctx, row)
      continue
    }
    if (row.by && (!found.people.includes(row.person) || !own.some((o) => o.person === row.by && o.mention === row.mention))) {
      await drop(ctx, row)
      continue
    }
    const at = dueAt({ date: found.date, time: found.time, remind: row.remind, zone: found.zone || row.zone })
    const fields = { date: found.date, time: found.time, block: found.block, seen: true }
    const moved = at === null || iso(at) !== row.at
    if (row.done && !moved) continue
    if (at === null || (at <= now && (moved || !row.timer))) await drop(ctx, row)
    else if (at > now && (moved || !row.timer)) {
      await arm(ctx, row, fields, at).catch((err) => {
        if (!isConflict(err)) throw err
      })
    } else if (found.date !== row.date || found.time !== row.time || found.block !== row.block || !row.seen) await col.update(row.id, fields)
  }
  await remindOthers(ctx, page, own, rows, mentioned, now)
  return true
}

async function remindOthers(ctx: Ctx, page: PageState, own: Row[], rows: Row[], mentioned: Map<string, Mentioned>, now: number): Promise<void> {
  const col = ctx.db.collection('reminders')
  for (const setter of own) {
    const found = mentioned.get(setter.mention)
    if (!found) continue
    const at = dueAt({ date: found.date, time: found.time, remind: setter.remind, zone: found.zone || setter.zone })
    if (at === null || at <= now) continue
    for (const person of found.people) {
      if (person === setter.person || rows.some((r) => r.mention === setter.mention && r.person === person)) continue
      const made = await col
        .insert({ page: page.id, mention: setter.mention, person, by: setter.person, remind: setter.remind, zone: setter.zone, date: found.date, time: found.time, at: iso(at), block: found.block, seen: true, timer: '' })
        .catch((err: unknown) => {
          if (isConflict(err)) return null
          throw err
        })
      if (made) {
        rows.push(made)
        await arm(ctx, made, {}, at).catch((err: unknown) => {
          if (!isConflict(err)) throw err
        })
      }
    }
  }
}

export async function remind(ctx: Ctx, id: string, timer: string): Promise<string[]> {
  const col = ctx.db.collection('reminders')
  const row = await col.get(id).catch(() => null)
  if (!row || row.timer !== timer) return []
  const page = await pageById(ctx, row.page)
  if (!page) {
    for (const mine of await col.list({ where: { page: row.page, person: row.person }, limit: PERSON_MAX })) await col.delete(mine.id)
    return []
  }
  if (page.status !== 'active') return []
  const when = `${row.date}${row.time ? ` ${row.time}` : ''}`
  await ctx.notify({
    to: [row.person],
    record: { collection: 'pages', id: page.id },
    title: `Reminder: ${page.title}`.slice(0, 200),
    body: when,
    path: `/pages/${page.id}`,
    key: `remind:${row.id}:${row.at}`,
    group: `page:${page.id}`,
    translations: {
      de: { title: `Erinnerung: ${page.title}`.slice(0, 200), body: when },
      nb: { title: `Påminnelse: ${page.title}`.slice(0, 200), body: when },
      pl: { title: `Przypomnienie: ${page.title}`.slice(0, 200), body: when },
    },
  })
  await col.update(row.id, { done: true, timer: '' })
  return [row.person]
}
