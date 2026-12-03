import { round, yearOf, type Day } from '../rules/core'
import { noticesDue, ruleKey } from '../shared/duties'
import { strings, type Key } from '../shared/strings'
import { accountLines, longAbsences, ownSickness, stateOf, syncAccount, yearsOf, type AccountState } from './account'
import type { Employment } from './hr'
import { listAll, type Ctx } from './model'

/** HR with the health role: who hears of the duties around sickness (BEM). */
export async function healthPeople(ctx: Ctx): Promise<string[]> {
  return [...new Set((await ctx.access.members('leaveHealth')).map((a) => a.userId))]
}

/** HR for leave: the people with the role and the workspace admins. */
export async function hrPeople(ctx: Ctx): Promise<string[]> {
  const [assigned, people] = await Promise.all([ctx.access.members('leaveAdmin'), ctx.people.list({ limit: 500 })])
  return [...new Set([...assigned.map((a) => a.userId), ...people.filter((p) => p.role === 'admin').map((p) => p.id)])]
}

/** A notice in every language, kept as evidence. */
async function send(ctx: Ctx, input: { state: AccountState; person: string; to: string[]; year: number; rule: string; recipient: 'person' | 'hr'; due: Day; vars: Record<string, string>; content: Record<string, unknown> }): Promise<void> {
  const key = ruleKey(input.rule) as Key
  const { [strings.source]: title = '', ...others } = strings.byLanguage(key, input.vars)
  const made = await ctx.db.collection('notices').insert({
    person: input.person,
    employment: input.state.employment.ref,
    year: input.year,
    rule: input.rule,
    to: input.recipient,
    due: input.due,
    sentAt: new Date().toISOString(),
    recipients: input.to,
    content: { ...input.content, title },
  })
  if (!input.to.length) return
  await ctx.notify({
    to: input.to,
    record: { collection: 'notices', id: made.id },
    title,
    translations: Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }])),
    path: input.recipient === 'person' ? '/' : '/hr',
    key: `notice:${made.id}`,
    group: `notices:${input.year}`,
  })
}

/** Expected or not: a sick note for each sick period, from the day the pack says (L9, L10, PQ15). */
async function certificatesFor(ctx: Ctx, state: AccountState, person: string): Promise<void> {
  const existing = new Set((await listAll(ctx, 'certificates', { employment: state.employment.ref })).map((c) => c.absence))
  for (const a of state.absences) {
    if (a.state !== 'approved' || existing.has(a.id) || !ownSickness(state.types, a)) continue
    const s = state.pack.sickness({ facts: state.facts, sick: [{ span: { from: a.startDate, to: a.endDate }, certificate: 'expected' }], on: a.startDate })
    const due = s.certificateFrom
    await ctx.db.collection('certificates').insert({
      person,
      employment: state.employment.ref,
      absence: a.id,
      state: due && due <= a.endDate ? 'expected' : 'none',
      dueFrom: due && due <= a.endDate ? due : null,
      kind: s.certificate,
    })
  }
}

/** Statutory reductions the pack finds (L17, PQ7), kept open for HR to declare or dismiss. */
async function reductionsFor(ctx: Ctx, state: AccountState, person: string): Promise<void> {
  const absences = longAbsences(state)
  if (!absences.length) return
  const known = new Set((await listAll(ctx, 'reductions', { employment: state.employment.ref })).map((r) => `${r.year}:${r.rule}:${r.from}`))
  for (const year of yearsOf(state)) {
    for (const r of state.pack.reductions({ facts: state.facts, year, absences })) {
      if (r.amount <= 0 || known.has(`${year}:${r.rule}:${r.because.from}`)) continue
      await ctx.db.collection('reductions').insert({ person, employment: state.employment.ref, year, amount: round(r.amount, 4), from: r.because.from, to: r.because.to, rule: r.rule, mode: r.mode, state: 'open' })
    }
  }
}

/** Records past the date the pack keeps them to, unless HR keeps them, are deleted for good (L24, PQ8). */
async function retentionFor(ctx: Ctx, state: AccountState): Promise<number> {
  const today = state.today
  let purged = 0
  const absences = ctx.db.collection('absences')
  for (const a of state.absences) {
    if (a.kept) continue
    const record = ownSickness(state.types, a) ? 'sickness' : 'absence'
    const until = state.pack.retention({ record, facts: state.facts, date: a.endDate })
    if (!until || until >= today) continue
    await absences.delete(a.id)
    purged += await absences.purge(a.id)
  }
  const certificates = ctx.db.collection('certificates')
  for (const c of await listAll(ctx, 'certificates', { employment: state.employment.ref })) {
    if (c.kept) continue
    const a = state.absences.find((x) => x.id === c.absence)
    const until = state.pack.retention({ record: 'certificate', facts: state.facts, date: a?.endDate ?? c.receivedOn ?? today })
    if (!until || until >= today) continue
    await certificates.delete(c.id)
    purged += await certificates.purge(c.id)
  }
  const births = ctx.db.collection('births')
  for (const b of await listAll(ctx, 'births', { employment: state.employment.ref })) {
    const until = state.pack.retention({ record: 'absence', facts: state.facts, date: b.periodTo ?? today })
    if (!until || until >= today) continue
    await births.delete(b.id)
    purged += await births.purge(b.id)
  }
  return purged
}

/**
 * Everything one leave account needs on a day, as the app: the account in line with the rules, sick notes
 * expected, the notices the pack schedules (kept as evidence), HR told of duties around sickness, statutory
 * reductions proposed, and records past their retention deleted.
 */
export async function runDuties(ctx: Ctx, employment: Employment, person: string): Promise<{ notices: number; purged: number }> {
  await syncAccount(ctx, employment, person)
  let state = await stateOf(ctx, employment)
  await certificatesFor(ctx, state, person)
  await reductionsFor(ctx, state, person)

  state = await stateOf(ctx, employment)
  const sent = await listAll(ctx, 'notices', { employment: employment.ref })
  const { lines } = accountLines(state)
  const unit = state.unit.unit
  const left = (year: number) => round(lines.filter((l) => l.year === year && l.part === 'statutory').reduce((s, l) => s + l.left, 0), 4)
  const years = [...new Set([yearOf(state.today) - 1, ...yearsOf(state)])].filter((y) => y <= yearOf(state.today))
  const due = noticesDue({ pack: state.pack, facts: state.facts, years, left, sent: sent.map((n) => ({ year: n.year, on: n.due, rule: n.rule, to: n.to })), sick: state.sick, today: state.today })
  let hr: string[] | null = null
  for (const n of due) {
    const parts = lines.filter((l) => l.year === n.year && l.left > 0).map((l) => ({ part: l.part, left: l.left, expiresOn: l.expiresOn }))
    const days = String(round(parts.reduce((s, p) => s + p.left, 0), 2))
    const vars = { days, unit, year: String(n.year), date: n.expiresOn ?? '', name: (await ctx.people.get(person))?.name ?? '' }
    const to = n.to === 'person' ? [person] : (hr ??= await hrPeople(ctx))
    await send(ctx, { state, person, to, year: n.year, rule: n.rule, recipient: n.to, due: n.due, vars, content: { parts, unit, expiresOn: n.expiresOn } })
  }

  // Duties around sickness go to HR once per rule and day the pack names (the BEM notice after six weeks).
  const sickness = state.pack.sickness({ facts: state.facts, sick: state.sick, on: state.today })
  for (const f of sickness.findings.filter((x) => x.to === 'hr' && x.severity === 'warning')) {
    const on = f.on ?? state.today
    if (sent.some((n) => n.rule === f.rule && n.due === on)) continue
    const vars = { name: (await ctx.people.get(person))?.name ?? '', date: on, ...Object.fromEntries(Object.entries(f.data).map(([k, v]) => [k, String(v)])) }
    await send(ctx, { state, person, to: await healthPeople(ctx), year: yearOf(on), rule: f.rule, recipient: 'hr', due: on, vars, content: { finding: f } })
  }

  const purged = await retentionFor(ctx, state)
  return { notices: due.length, purged }
}
