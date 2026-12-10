import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { sameDayRefusal } from '../shared/hr'
import { countryName } from '../shared/country-names'
import { APPROVAL_KINDS, HEALTH_FIELDS, IDENTIFIER_FIELDS, type ProposalReason } from '../shared/proposals'
import { CONDITION_NAMES, KIND_NAMES, LABELS, PAY_PER, PAY_REASON_TEXT, TITLES, VALUES, fill, proposalLanguage, type ProposalLanguage } from '../shared/proposal-text'
import { changePercent } from '../shared/pay'
import { forbidden, hrOfPerson, hrScope, listAll, notFound, type Ctx, type Rec } from './model'
import { nameOf, orgDateIssue, planOrgChange, writeDetails } from './people'
import { asApprovalsSees, selfModes } from './proposals'
import { approvals, type Line, type Step } from './approvals'
import { companyHr } from './reminders'
import { writeWorkingTime } from './time'
import { checkPayChange, writePay, type PayChange } from './pay'
import { dayOf } from './zones'

/** Approvals takes at most this many lines, sources and observers (approval@1). */
const MAX_LINES = 20
const MAX_SOURCES = 20
const MAX_OBSERVERS = 50

const DATE_KEYS = new Set(['validFrom', 'until', 'dateOfBirth', 'workPermitValidUntil', 'disabilityValidUntil', 'disabilitySince'])
const PEOPLE_KEYS = new Set(['manager', 'dottedLineManager'])
/** Countries are named in the approver's language, never shown as their code (OPEN-229). */
const COUNTRY_KEYS = new Set(['nationality', 'birthCountry', 'privateCountry', 'country'])
/** Inputs that only carry how a change is applied, never something an approver decides on. */
const HIDDEN_KEYS = new Set(['template', 'rotation', 'keepsSplit', 'split'])




const word = (key: string, lang: ProposalLanguage) => VALUES[key]?.[lang] ?? key

async function valueText(ctx: Ctx, key: string, value: unknown, lang: ProposalLanguage): Promise<string> {
  if (value === null || value === undefined || value === '') return word('empty', lang)
  if (typeof value === 'boolean') return word(value ? 'yes' : 'no', lang)
  if (typeof value === 'number') return new Intl.NumberFormat(lang).format(value)
  const text = String(value)
  if (DATE_KEYS.has(key)) return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${text}T00:00:00Z`))
  if (COUNTRY_KEYS.has(key)) return countryName(text, lang)
  if (PEOPLE_KEYS.has(key)) {
    const p = await ctx.db.collection('employees').get(text)
    return p ? nameOf(p) : text
  }
  if (key === 'team') return (await ctx.db.collection('teams').get(text))?.name ?? text
  if (key === 'location') return (await ctx.db.collection('locations').get(text))?.name ?? text
  return VALUES[text]?.[lang] ?? text
}

/** The parts of an org change: the org values (none when only pay changes) and the base pay changing along. */
type OrgChanges = { values?: Record<string, unknown>; split?: unknown; keepsSplit?: boolean; pay?: PayChange }

function payText(pay: PayChange, lang: ProposalLanguage): string {
  const amount = new Intl.NumberFormat(lang, { style: 'currency', currency: pay.amount.currency }).format(Number(pay.amount.amount))
  const per = fill(PAY_PER[pay.interval][lang], { amount })
  return pay.interval === 'month' && pay.paymentsPerYear && pay.paymentsPerYear !== 12 ? `${per} × ${pay.paymentsPerYear}` : per
}

/** Base pay before and after, with the change in percent, for those asked only: observers do not read pay. */
function payLines(org: OrgChanges, before: Record<string, unknown>, lang: ProposalLanguage): Line[] {
  if (!org.pay) return []
  const was = (before.pay ?? null) as PayChange | null
  const after = payText(org.pay, lang)
  const prev = was ? payText(was, lang) : null
  const pct = changePercent(was, org.pay)
  const shift = pct === null ? '' : ` (${pct > 0 ? '+' : ''}${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(pct)} %)`
  return [
    { label: LABELS.basePay![lang], value: prev && prev !== after ? `${prev} → ${after}${shift}` : after, confidential: true },
    ...(org.pay.reason ? [{ label: LABELS.payReason![lang], value: PAY_REASON_TEXT[org.pay.reason][lang], confidential: true }] : []),
  ]
}

/** What policies of the Approvals app may compare for an org change: whether pay changes along, and by how many percent. */
function attributesOf(p: Rec<'proposals'>): Record<string, number | string> | undefined {
  if (p.area !== 'org') return undefined
  const org = (p.changes ?? {}) as OrgChanges
  if (!org.pay) return { pay: 'no' }
  const pct = changePercent((((p.before ?? {}) as Record<string, unknown>).pay ?? null) as PayChange | null, org.pay)
  return { pay: 'yes', ...(pct === null ? {} : { payChange: pct }) }
}

/** What approvers read: each changed field, before and after, in the proposer's language; health data only as changed. */
async function linesOf(ctx: Ctx, p: Rec<'proposals'>, lang: ProposalLanguage): Promise<Line[]> {
  const changes = (p.area === 'org' ? ((p.changes as OrgChanges | null)?.values ?? {}) : (p.changes ?? {})) as Record<string, unknown>
  const before = (p.before ?? {}) as Record<string, unknown>
  const confidential = p.area === 'personalDetails'
  const lines: Line[] = []
  if (p.validFrom) lines.push({ label: LABELS.validFrom![lang], value: await valueText(ctx, 'validFrom', p.validFrom, lang) })
  if (p.until) lines.push({ label: LABELS.until![lang], value: await valueText(ctx, 'until', p.until, lang) })
  if (HEALTH_FIELDS.some((k) => k in changes)) lines.push({ label: LABELS.disability![lang], value: word('changed', lang), confidential })
  if (IDENTIFIER_FIELDS.some((k) => k in changes)) lines.push({ label: LABELS.nationalId![lang], value: word('changed', lang), confidential })
  for (const [key, value] of Object.entries(changes)) {
    if (HIDDEN_KEYS.has(key) || (HEALTH_FIELDS as readonly string[]).includes(key) || (IDENTIFIER_FIELDS as readonly string[]).includes(key)) continue
    const after = await valueText(ctx, key, value, lang)
    const was = key in before ? await valueText(ctx, key, before[key], lang) : null
    lines.push({ label: LABELS[key]?.[lang] ?? key, value: was !== null && was !== after ? `${was} → ${after}` : after, ...(confidential ? { confidential } : {}) })
  }
  if (p.area === 'org') lines.push(...payLines((p.changes ?? {}) as OrgChanges, before, lang))
  return lines.slice(0, MAX_LINES)
}

const unique = (ids: readonly (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))]

/** Who decides while the workspace set no steps for HR Core: HR for contact and personal details, the manager for working time and org changes. */
async function fallbackOf(ctx: Ctx, p: Rec<'proposals'>): Promise<Step[] | undefined> {
  if (p.area === 'workingTime' || p.area === 'org') return [{ mode: 'any' as const, sources: [{ type: 'manager' as const }] }]
  const hr = unique((p.readers ?? []).length ? [...(p.readers ?? [])] : await companyHr(ctx)).filter((id) => id !== p.person && id !== p.requestedBy)
  return hr.length ? [{ mode: 'any' as const, sources: hr.slice(0, MAX_SOURCES).map((person) => ({ type: 'person' as const, person })) }] : undefined
}

/** The kinds HR Core asks about, with what a policy can check of an org change (`attributesOf`). */
export function approvalKinds() {
  const areas = Object.keys(APPROVAL_KINDS) as (keyof typeof APPROVAL_KINDS)[]
  const org = [APPROVAL_KINDS.org]
  return {
    kinds: areas.map((area) => ({ kind: APPROVAL_KINDS[area], names: KIND_NAMES[area] })),
    attributes: [
      { key: 'pay', names: CONDITION_NAMES.pay, type: 'word' as const, kinds: org },
      { key: 'payChange', names: CONDITION_NAMES.payChange, type: 'number' as const, kinds: org },
    ],
    values: [
      { attribute: 'pay', value: 'yes', names: CONDITION_NAMES.yes },
      { attribute: 'pay', value: 'no', names: CONDITION_NAMES.no },
    ],
  }
}

/** Asks Approvals about a new proposal, or applies it at once where no approval is needed or none can be asked. */
export async function askAbout(ctx: Ctx, p: Rec<'proposals'>): Promise<void> {
  if (p.state !== 'inApproval' || p.approval) return
  if (!p.needsApproval) return applyProposal(ctx, p, 'direct')
  const person = await ctx.db.collection('employees').get(p.employee)
  if (!person) return
  // Approvals asks about a person; HR's change about someone without an account goes ahead as before.
  if (!p.person) return p.area === 'org' ? applyProposal(ctx, p, 'noAccount') : declineProposal(ctx, p, 'noAccount')
  const lang = proposalLanguage(p.language)
  const fallback = await fallbackOf(ctx, p)
  const observers = p.area === 'workingTime' || p.area === 'org' ? unique([...(p.readers ?? [])]).filter((id) => id !== p.person && id !== p.requestedBy).slice(0, MAX_OBSERVERS) : []
  const date = p.validFrom ? await valueText(ctx, 'validFrom', p.validFrom, lang) : ''
  // Names the kinds for approval admins each time, without a key: a refusal (the app not yet allowed, an Approvals that
  // does not know `describe` yet) must not be kept. The request goes on either way.
  await approvals(ctx).call('approval@1', 'describe', approvalKinds()).catch(() => undefined)
  const asked = await approvals(ctx).call(
    'approval@1',
    'request',
    {
      subject: p.person,
      requestedBy: p.requestedBy ?? p.person,
      kind: APPROVAL_KINDS[p.area],
      target: p.id,
      title: fill(TITLES[p.area][lang], { name: nameOf(person), date }).slice(0, 200),
      summary: await linesOf(ctx, p, lang),
      ...(attributesOf(p) ? { attributes: attributesOf(p) } : {}),
      ...(observers.length ? { observers } : {}),
      ...(fallback ? { fallback } : {}),
    },
    { idempotencyKey: `proposal:${p.id}` },
  )
  // Without the Approvals app nobody can approve: a person's own change waits for HR, HR's own change goes ahead.
  if (asked.status === 'none') return p.area === 'org' ? applyProposal(ctx, p, 'noApprovals') : declineProposal(ctx, p, 'noApprovals')
  const result = asked.result
  await ctx.db.collection('proposals').update(p.id, { approval: result.id })
  const now = await ctx.db.collection('proposals').get(p.id)
  if (!now) return
  if (result.state === 'approved') await applyProposal(ctx, now)
  else if (result.state === 'rejected') await declineProposal(ctx, now)
}

async function declineProposal(ctx: Ctx, p: Rec<'proposals'>, reason?: ProposalReason, decision?: { by?: string | null; note?: string | null }): Promise<void> {
  if (p.state !== 'inApproval') return
  await ctx.db.collection('proposals').transition(p.id, 'decline', {
    data: { decidedAt: new Date().toISOString(), decidedBy: decision?.by ?? null, note: decision?.note ?? null, ...(reason ? { reason } : {}) },
  })
}

/** Makes the change as the app, which may write what the person may not; a change that no longer fits (the employment ended, a change planned meanwhile) fails with the reason. */
export async function applyProposal(ctx: Ctx, p: Rec<'proposals'>, reason?: ProposalReason, decision?: { by?: string | null; note?: string | null }): Promise<void> {
  if (p.state !== 'inApproval') return
  const changes = (p.changes ?? {}) as Record<string, unknown>
  try {
    if (p.area === 'contact') {
      await ctx.db.collection('employees').update(p.employee, changes as Partial<Rec<'employees'>>)
    } else if (p.area === 'personalDetails') {
      const person = await ctx.db.collection('employees').get(p.employee)
      if (!person) throw notFound('Person')
      await writeDetails(ctx, person, changes, p.validFrom ?? null, false)
    } else {
      const e = p.employment ? await ctx.db.collection('employments').get(p.employment) : null
      if (!e || e.state === 'left' || !p.validFrom) throw new Error('The employment has ended')
      const withOrg = p.area !== 'org' || Boolean((changes as OrgChanges).values)
      const refusal = withOrg ? sameDayRefusal(await listAll(ctx, p.area === 'org' ? 'orgAssignments' : 'workingTimes', { employment: e.id }), p.validFrom, await dayOf(ctx, e)) : null
      if (refusal) throw new Error(refusal)
      if (p.area === 'workingTime') {
        const template = typeof changes.template === 'string' ? await ctx.db.collection('workingTimeTemplates').get(changes.template) : null
        await writeWorkingTime(ctx, e, template, { ...(changes as object), validFrom: p.validFrom }, false)
      } else {
        const issue = orgDateIssue(e, p.validFrom, p.until)
        if (issue) throw new Error(issue)
        const org = changes as OrgChanges
        // Both parts are checked again before either is written: the pay may have been changed meanwhile.
        const pay = org.pay ? await checkPayChange(ctx, e, p.validFrom, org.pay) : null
        if (org.values) await planOrgChange(ctx, e, p.validFrom, p.until, org.values as never, org.keepsSplit ? undefined : ((org.split ?? null) as never))
        if (pay) await writePay(ctx, e, p.validFrom, pay)
      }
    }
  } catch (err) {
    await ctx.db.collection('proposals').transition(p.id, 'fail', { data: { decidedAt: new Date().toISOString(), note: (err instanceof Error ? err.message : 'It could not be applied').slice(0, 2000) } })
    return
  }
  await ctx.db.collection('proposals').transition(p.id, 'apply', {
    data: { decidedAt: new Date().toISOString(), decidedBy: decision?.by ?? null, note: decision?.note ?? null, ...(reason ? { reason } : {}) },
  })
}

/** The proposal an approval is about: HR Core names its proposal as the request's target. */
async function proposalOf(ctx: Ctx, ref: string): Promise<{ p: Rec<'proposals'>; decision: { by: string | null; note: string | null } } | null> {
  const item = await approvals(ctx).get(ref)
  const target = typeof item?.target === 'string' ? item.target : null
  if (!target) return null
  const p = await ctx.db.collection('proposals').get(target).catch(() => null)
  if (!p || (p.approval && p.approval !== ref)) return null
  return { p, decision: { by: typeof item?.decidedBy === 'string' ? item.decidedBy : null, note: typeof item?.note === 'string' ? item.note : null } }
}

export const proposalCreated = defineTrigger(
  app,
  { on: { collection: 'proposals', event: 'created' }, as: 'app', description: 'Asks the Approvals app about a proposed change, or applies it where the person may change it at once' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const p = await ctx.db.collection('proposals').get(event.recordId)
    if (p) await askAbout(ctx, p)
  },
)

export const proposalChanged = defineTrigger(
  app,
  { on: { collection: 'proposals', event: 'transition', transition: 'withdraw' }, as: 'app', description: 'Withdraws the request in the Approvals app when a proposal is withdrawn here' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const p = await ctx.db.collection('proposals').get(event.recordId)
    if (p?.state !== 'withdrawn' || !p.approval) return
    // A request Approvals already closed stays as it is.
    await approvals(ctx).call('approval@1', 'withdraw', { approval: p.approval }, { idempotencyKey: `withdraw:${p.id}` }).catch(() => undefined)
  },
)

export const approvalApproved = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'approved' }, as: 'app', description: 'Applies a proposed change once the Approvals app approved it' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await proposalOf(ctx, event.ref)
    if (found) await applyProposal(ctx, found.p, undefined, found.decision)
  },
)

export const approvalRejected = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'rejected' }, as: 'app', description: 'Closes a proposed change the Approvals app rejected, with the reason given' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await proposalOf(ctx, event.ref)
    if (found) await declineProposal(ctx, found.p, undefined, found.decision)
  },
)

export const withdrawProposal = defineAction(
  app,
  {
    title: 'Withdraw proposed change',
    description: 'Takes back a change that waits for approval: by whoever proposed it, or HR of the person. The request in the Approvals app is withdrawn too. Returns the proposal.',
    effect: 'write',
    input: {
      proposal: f.ref('proposals', { required: true, label: 'Proposed change' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    const p = await ctx.db.collection('proposals').get(input.proposal)
    if (!p) throw notFound('Proposed change')
    if (p.requestedBy !== ctx.user.id && !(await hrOfPerson(ctx, await hrScope(ctx), p.employee))) throw forbidden('Only who proposed it and HR withdraw a proposed change')
    if (p.state !== 'inApproval') return p
    return ctx.db.collection('proposals').transition(p.id, 'withdraw', { data: { decidedAt: new Date().toISOString(), decidedBy: ctx.user.id, note: input.note ?? null } })
  },
)

export const personProposals = defineAction(
  app,
  {
    title: 'Proposed changes of a person',
    description: 'The changes proposed about a person that the caller may read: those waiting, then the 20 last decided. For the person themself also how their legal entity lets them change contact, personal details and working time (direct, approval or hr).',
    effect: 'read',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const all = await Promise.all((await listAll(ctx, 'proposals', { employee: person.id })).map((p) => asApprovalsSees(ctx, p)))
    const open = all.filter((p) => p.state === 'inApproval').sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const decided = all.filter((p) => p.state !== 'inApproval').sort((a, b) => (b.decidedAt ?? b.updatedAt).localeCompare(a.decidedAt ?? a.updatedAt)).slice(0, 20)
    const self = Boolean(person.account) && person.account === ctx.user.id
    return { open, decided, modes: self ? await selfModes(ctx, person.id) : null }
  },
)

export const proposalHistory = defineAction(
  app,
  {
    title: 'Approved and declined changes of a person',
    description:
      'For the history of a person: every change proposed about them that the caller may read, newest first, with who proposed it and when, who decided and when (approved, declined, withdrawn, or could not be applied), the employment it was about, and what it changes, before and after, in the given language. A change made at once without approval names no approver. HR of the person only.',
    effect: 'read',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      language: f.string({ maxLength: 10, label: 'Language', description: 'The language of the lines; default English.' }),
    },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    if (!(await hrOfPerson(ctx, await hrScope(ctx), person.id))) throw forbidden('Only HR of this person reads the history')
    const lang = proposalLanguage(input.language)
    const all = await Promise.all((await listAll(ctx, 'proposals', { employee: person.id })).map((p) => asApprovalsSees(ctx, p)))
    const sorted = all.sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt)).slice(0, 200)
    const changes = []
    for (const p of sorted) {
      changes.push({
        id: p.id,
        area: p.area,
        employment: p.employment ?? null,
        state: p.state,
        reason: p.reason ?? null,
        validFrom: p.validFrom ?? null,
        until: p.until ?? null,
        requestedBy: p.requestedBy ?? null,
        requestedAt: p.createdAt,
        // Applied at once, a change has no approver: who made it is who proposed it.
        decidedBy: p.reason === 'direct' ? null : (p.decidedBy ?? null),
        decidedAt: p.decidedAt ?? null,
        note: p.note ?? null,
        lines: await linesOf(ctx, p, lang),
      })
    }
    return { changes }
  },
)
