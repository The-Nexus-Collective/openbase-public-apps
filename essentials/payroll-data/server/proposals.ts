import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { quietly } from '../shared/hr'
import { areaKey, fieldKey, strings } from '../shared/strings'
import { AREAS, type Values } from '../rules/fields'
import { checkChange, isSelf, subjectOf, writeArea } from './master'
import { canPayroll, conflict, forbidden, hasRole, notFound, requireAnyPayroll, scopeOf, teamsOf, type Ctx, type Rec } from './model'
import { todayOfEmployment } from './zones'

type Line = { label: string; value: string; confidential?: boolean }
type Step = { mode: 'all' | 'any'; sources: { type: 'person'; person: string }[] }
type Called<T> = { status: 'ok'; result: T } | { status: 'none' }

/** `ctx.formats` for approval@1, which the SDK does not type. */
type Approvals = {
  call(format: 'approval@1', action: 'request', input: { subject: string; requestedBy: string; kind: string; target: string; title: string; titles?: Record<string, string>; summary: Line[]; fallback?: Step[] }, options: { idempotencyKey: string }): Promise<Called<{ id: string; state: string }>>
  call(format: 'approval@1', action: 'withdraw', input: { approval: string }, options: { idempotencyKey: string }): Promise<Called<{ id: string; state: string }>>
  get(ref: string): Promise<Record<string, unknown> | null>
}
const approvals = (ctx: Ctx): Approvals => ctx.formats as unknown as Approvals

/** Approvals takes at most this many lines and sources (approval@1). */
const MAX_LINES = 20
const MAX_SOURCES = 20


/**
 * Who does payroll for a legal entity, never those in `except` (the person themself, the one who submitted):
 * its payroll team where it has one, so a company with country payroll is not told the other country's work
 * (OPEN-242). Only when the team names nobody else, or without a legal entity, the payroll roles and workspace admins.
 */
export async function payrollPeople(ctx: Ctx, except: readonly (string | null | undefined)[] = [], legalEntity?: string): Promise<string[]> {
  const team = legalEntity ? [...new Set((await scopeOf(ctx, legalEntity)).team)].filter((id) => !except.includes(id)) : []
  if (team.length) return team
  const [admins, payroll, everyone] = await Promise.all([ctx.access.members('payrollAdmin'), ctx.access.members('payroll'), ctx.people.list()])
  const ids = [...admins.map((m) => m.userId), ...payroll.map((m) => m.userId), ...everyone.filter((p) => p.role === 'admin').map((p) => p.id)]
  return [...new Set(ids)].filter((id) => !except.includes(id))
}

function valueText(value: unknown, lang: string): string {
  const t = strings.for(lang)
  if (value === null || value === undefined || value === '') return t('empty')
  if (typeof value === 'boolean') return t(value ? 'yes' : 'no')
  if (typeof value === 'number') return new Intl.NumberFormat(t.language).format(value)
  if (Array.isArray(value)) return t('entries', { count: value.length })
  return String(value)
}

/** What approvers read, in the person's language: each changed field with its new value, all confidential. */
function linesOf(p: Rec<'proposals'>): Line[] {
  const t = strings.for(p.language)
  const lines: Line[] = [{ label: t('validFrom'), value: new Intl.DateTimeFormat(t.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${p.validFrom}T00:00:00Z`)) }]
  for (const [key, value] of Object.entries((p.changes ?? {}) as Values)) lines.push({ label: t(fieldKey(key)), value: valueText(value, t.language), confidential: true })
  return lines.slice(0, MAX_LINES)
}

/** Applies a proposal as the app: a new row of master data from its day. A change that no longer fits fails with the reason. */
export async function applyProposal(ctx: Ctx, p: Rec<'proposals'>, decision: { by?: string | null; note?: string | null } = {}): Promise<Rec<'proposals'>> {
  if (p.state !== 'open') return p
  let record: string
  try {
    const s = await subjectOf(ctx, p.employment)
    const change = checkChange(s, p.area, p.validFrom, p.changes ?? {}, true)
    record = (await writeArea(ctx, s, p.area, p.validFrom, change, { source: 'person', proposal: p.id, document: p.document })).id
  } catch (err) {
    const note = (err instanceof Error ? err.message : 'It could not be applied').slice(0, 2000)
    return ctx.db.collection('proposals').transition(p.id, 'fail', { data: { decidedAt: new Date().toISOString(), note } })
  }
  const done = await ctx.db.collection('proposals').transition(p.id, 'apply', { data: { decidedAt: new Date().toISOString(), decidedBy: decision.by ?? null, note: decision.note ?? null, record } })
  await tell(ctx, done, 'proposalApplied')
  return done
}

async function declineProposal(ctx: Ctx, p: Rec<'proposals'>, decision: { by?: string | null; note?: string | null } = {}): Promise<Rec<'proposals'>> {
  if (p.state !== 'open') return p
  const done = await ctx.db.collection('proposals').transition(p.id, 'decline', { data: { decidedAt: new Date().toISOString(), decidedBy: decision.by ?? null, note: decision.note ?? null } })
  await tell(ctx, done, 'proposalDeclined')
  return done
}

/** Tells the person, in their language, what became of their change. */
async function tell(ctx: Ctx, p: Rec<'proposals'>, key: 'proposalApplied' | 'proposalDeclined'): Promise<void> {
  const { [strings.source]: en, ...others } = strings.byLanguage(key)
  const area = strings.byLanguage(areaKey(p.area))
  const body = (lang: string) => area[lang] ?? area[strings.source] ?? ''
  await quietly(
    () =>
      ctx.notify({
        to: [p.person],
        title: en ?? '',
        body: body(strings.source),
        translations: Object.fromEntries(Object.entries(others).map(([l, title]) => [l, { title, body: body(l) }])),
        path: '/me',
        key: `${key}:${p.id}`,
        record: { collection: 'proposals', id: p.id },
      }),
    null,
  )
}

/**
 * Names the two kinds Payroll data asks Approvals about, in every language, so approval admins choose them by name
 * (approval@1 describe, OPEN-267 #23). Each time, without a key: a refusal (Payroll data not yet allowed, an Approvals
 * that does not know `describe` yet) must not be kept. The request goes on either way.
 */
export async function describeKinds(ctx: Ctx): Promise<void> {
  const kinds = [
    { kind: 'payroll-master-data', names: strings.byLanguage('proposals') },
    { kind: 'payroll-close', names: strings.byLanguage('months') },
  ]
  await (ctx.formats as unknown as { call(format: 'approval@1', action: 'describe', input: { kinds: unknown[] }): Promise<unknown> }).call('approval@1', 'describe', { kinds }).catch(() => undefined)
}

/** Asks the Approvals app about a new proposal; without it, the payroll roles confirm it in Payroll data. */
export async function askAbout(ctx: Ctx, p: Rec<'proposals'>): Promise<void> {
  if (p.state !== 'open' || p.approval) return
  const t = strings.for(p.language)
  const confirmers = await payrollPeople(ctx, [p.person], p.legalEntity)
  const fallback: Step[] | undefined = confirmers.length ? [{ mode: 'any', sources: confirmers.slice(0, MAX_SOURCES).map((person) => ({ type: 'person', person })) }] : undefined
  await describeKinds(ctx)
  const asked = await quietly(
    () =>
      approvals(ctx).call(
        'approval@1',
        'request',
        {
          subject: p.person,
          requestedBy: p.person,
          kind: 'payroll-master-data',
          target: p.id,
          title: t('approvalTitle', { area: t(areaKey(p.area)) }).slice(0, 200),
          // The title in each approver's language (OPEN-251); the person's own language stays the fallback.
          titles: Object.fromEntries(strings.languages.map((l) => [l, strings.for(l)('approvalTitle', { area: strings.for(l)(areaKey(p.area)) }).slice(0, 200)])),
          summary: linesOf(p),
          ...(fallback ? { fallback } : {}),
        },
        { idempotencyKey: `proposal:${p.id}` },
      ),
    { status: 'none' } as Called<{ id: string; state: string }>,
  )
  if (asked.status === 'none') {
    const { [strings.source]: en, ...others } = strings.byLanguage('proposalWaiting')
    await quietly(() => ctx.notify({ to: confirmers, title: en ?? '', translations: Object.fromEntries(Object.entries(others).map(([l, title]) => [l, { title }])), path: '/proposals', key: `waiting:${p.id}`, record: { collection: 'proposals', id: p.id } }), null)
    return
  }
  await ctx.db.collection('proposals').update(p.id, { approval: asked.result.id })
  const now = await ctx.db.collection('proposals').get(p.id)
  if (!now) return
  if (asked.result.state === 'approved') await applyProposal(ctx, now)
  else if (asked.result.state === 'rejected') await declineProposal(ctx, now)
}

export const proposeChange = defineAction(
  app,
  {
    title: 'Propose a change to my payroll data',
    description:
      'The person proposes a change to their own payroll master data for one employment (P10): tax ID, insurance number and insurer, bank account, tax office, PIT-2 and PPK statements, children; only the fields their country lets them propose, each checked. The payroll roles confirm it through the Approvals app, or in HR Payroll data without one. Answers the proposal.',
    effect: 'write',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      area: f.enum(AREAS, { required: true, label: 'Area' }),
      validFrom: f.date({ label: 'From', description: 'Today when empty.' }),
      changes: f.json({ required: true, label: 'Changes', description: 'The fields to set; null clears one.' }),
      document: f.file({ accept: ['application/pdf', 'image/png', 'image/jpeg'], label: 'Document' }),
      language: f.string({ maxLength: 10, label: 'Language', description: 'The person’s language, in which approvers read the request.' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const s = await subjectOf(ctx, input.employment)
    if (!isSelf(ctx, s)) throw forbidden('Each person proposes changes to their own payroll data only')
    const validFrom = input.validFrom ?? (await todayOfEmployment(ctx, s.employment))
    const changes = checkChange(s, input.area, validFrom, input.changes, true)
    const p = await ctx.db.collection('proposals').insert({
      person: ctx.user.id,
      employee: s.employee?.ref ?? '',
      employment: s.employment.ref,
      legalEntity: s.entity.ref,
      country: s.entity.country,
      area: input.area,
      validFrom,
      changes,
      language: strings.for(input.language ?? null).language,
      state: 'open',
      team: (await scopeOf(ctx, s.entity.ref)).team,
      ...(input.document ? { document: input.document } : {}),
    })
    return { id: p.id, state: p.state }
  },
)

export const decideProposal = defineAction(
  app,
  {
    title: 'Confirm or decline a proposed change',
    description:
      'The payroll roles confirm or decline a person’s proposed change in HR Payroll data, where it waits for no request in the Approvals app; a request that waits there is decided there. Nobody decides their own change. Confirmed, the change becomes the person’s master data from its day. Answers the proposal.',
    effect: 'write',
    input: {
      proposal: f.ref('proposals', { required: true, label: 'Proposed change' }),
      decision: f.enum(['approve', 'decline'] as const, { required: true, label: 'Decision' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const p = await ctx.db.collection('proposals').get(input.proposal)
    if (!p) throw notFound('Proposed change')
    if (!(await canPayroll(ctx, p.legalEntity))) throw forbidden('Only payroll of the legal entity confirms changes')
    if (p.person === ctx.user.id) throw forbidden('Nobody confirms their own change')
    if (p.state !== 'open') throw conflict('This change was decided already')
    if (p.approval) throw conflict('This change waits in the Approvals app; decide it there')
    const decision = { by: ctx.user.id, note: input.note ?? null }
    const done = input.decision === 'approve' ? await applyProposal(ctx, p, decision) : await declineProposal(ctx, p, decision)
    return { id: done.id, state: done.state }
  },
)

export const withdrawProposal = defineAction(
  app,
  {
    title: 'Withdraw a proposed change',
    description: 'Takes back a change that waits for confirmation: by the person who proposed it, or the payroll roles. A request in the Approvals app is withdrawn too. Answers the proposal.',
    effect: 'write',
    input: { proposal: f.ref('proposals', { required: true, label: 'Proposed change' }), note: f.text({ maxLength: 2000, label: 'Note' }) },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const p = await ctx.db.collection('proposals').get(input.proposal)
    if (!p) throw notFound('Proposed change')
    if (p.person !== ctx.user.id && !(await canPayroll(ctx, p.legalEntity))) throw forbidden('Only the person and payroll of the legal entity withdraw a change')
    if (p.state !== 'open') return { id: p.id, state: p.state }
    const done = await ctx.db.collection('proposals').transition(p.id, 'withdraw', { data: { decidedAt: new Date().toISOString(), decidedBy: ctx.user.id, note: input.note ?? null } })
    return { id: done.id, state: done.state }
  },
)

export const openProposals = defineAction(
  app,
  {
    title: 'Changes waiting for confirmation',
    description: 'Every proposed change still open, oldest first, with the person’s employment, area, day, the changed fields and whether a request waits in the Approvals app. Payroll roles only.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireAnyPayroll(ctx)
    const all = await hasRole(ctx, 'payroll')
    const mine = all ? [] : (await teamsOf(ctx)).payroll
    const open = (await ctx.db.collection('proposals').list({ where: { state: 'open' }, limit: 500 })).filter((p) => all || mine.includes(p.legalEntity))
    return {
      items: open
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((p) => ({ id: p.id, person: p.person, employment: p.employment, legalEntity: p.legalEntity, area: p.area, validFrom: p.validFrom, changes: p.changes ?? {}, approval: p.approval ?? null, createdAt: p.createdAt, own: p.person === ctx.user.id })),
    }
  },
)

export const proposalCreated = defineTrigger(
  app,
  { on: { collection: 'proposals', event: 'created' }, as: 'app', description: 'Asks the Approvals app about a person’s proposed change, or tells the payroll roles it waits for them' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const p = await ctx.db.collection('proposals').get(event.recordId)
    if (p) await askAbout(ctx, p)
  },
)

export const proposalWithdrawn = defineTrigger(
  app,
  { on: { collection: 'proposals', event: 'transition', transition: 'withdraw' }, as: 'app', description: 'Withdraws the request in the Approvals app when a proposed change is withdrawn here' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const p = await ctx.db.collection('proposals').get(event.recordId)
    if (p?.state !== 'withdrawn' || !p.approval) return
    await quietly(() => approvals(ctx).call('approval@1', 'withdraw', { approval: p.approval! }, { idempotencyKey: `withdraw:${p.id}` }), null)
  },
)

/** The proposal an approval is about: Payroll data names its proposal as the request's target. */
async function proposalOf(ctx: Ctx, ref: string): Promise<{ p: Rec<'proposals'>; decision: { by: string | null; note: string | null } } | null> {
  const item = await quietly(() => approvals(ctx).get(ref), null)
  const target = typeof item?.target === 'string' ? item.target : null
  if (!target) return null
  const p = await quietly(() => ctx.db.collection('proposals').get(target), null)
  if (!p || (p.approval && p.approval !== ref)) return null
  return { p, decision: { by: typeof item?.decidedBy === 'string' ? item.decidedBy : null, note: typeof item?.note === 'string' ? item.note : null } }
}

export const approvalApproved = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'approved' }, as: 'app', description: 'Applies a proposed change once the Approvals app approved it' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await proposalOf(ctx, event.ref)
    if (found) await applyProposal(ctx, found.p, found.decision)
  },
)

export const approvalWithdrawn = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'withdrawn' }, as: 'app', description: 'When a request is withdrawn in the Approvals app, the change waits for the payroll roles in HR Payroll data' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await proposalOf(ctx, event.ref)
    if (found?.p.state === 'open') await ctx.db.collection('proposals').update(found.p.id, { approval: null })
  },
)

export const approvalRejected = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'rejected' }, as: 'app', description: 'Closes a proposed change the Approvals app rejected, with the reason given' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await proposalOf(ctx, event.ref)
    if (found) await declineProposal(ctx, found.p, found.decision)
  },
)
