import { DEFAULT_MODES, MODE_FIELDS, strictest, type ProposalArea, type SelfArea, type SelfMode } from '../shared/proposals'
import { proposalLanguage } from '../shared/proposal-text'
import { conflict, listAll, teamMembers, type Ctx, type Rec } from './model'
import { approvals } from './approvals'

/**
 * Proposed changes (package 19, ADR 0009): what a person changes about
 * themself where their legal entity asks for it, and the org changes HR plans
 * where the legal entity wants them approved, wait in `proposals` until the
 * Approvals app decides. This module only records them; `proposal-flow.ts`
 * asks Approvals and applies the result as the app.
 */

/** The running employments of a person, or all of them once none runs. */
async function employmentsOf(ctx: Ctx, employee: string): Promise<Rec<'employments'>[]> {
  const all = await listAll(ctx, 'employments', { employee })
  const running = all.filter((e) => e.state !== 'left')
  return running.length ? running : all
}

/** How the person changes this area about themself: the strictest setting of the legal entities they work for. */
export async function selfModeOf(ctx: Ctx, employee: string, area: SelfArea): Promise<SelfMode> {
  const entities = new Map((await listAll(ctx, 'legalEntities')).map((l) => [l.id, l]))
  const modes = (await employmentsOf(ctx, employee)).map((e) => (entities.get(e.legalEntity)?.[MODE_FIELDS[area]] as SelfMode | null | undefined) ?? DEFAULT_MODES[area])
  return strictest(modes, DEFAULT_MODES[area])
}

/** Every area at once, for the person's own pages. */
export async function selfModes(ctx: Ctx, employee: string): Promise<Record<SelfArea, SelfMode>> {
  return {
    contact: await selfModeOf(ctx, employee, 'contact'),
    personalDetails: await selfModeOf(ctx, employee, 'personalDetails'),
    workingTime: await selfModeOf(ctx, employee, 'workingTime'),
  }
}

/** Whether the legal entity of an employment wants HR's org changes approved. */
export async function orgChangesNeedApproval(ctx: Ctx, e: Rec<'employments'>): Promise<boolean> {
  const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
  return Boolean(entity?.approveOrgChanges)
}

/** The HR who see a proposal: for personal details those with that right, else all HR teams of the person. */
export async function proposalReaders(ctx: Ctx, employee: string, area: ProposalArea): Promise<string[]> {
  const members = await teamMembers(ctx, await employmentsOf(ctx, employee))
  return area === 'personalDetails' ? members.private : members.team
}

export type NewProposal = {
  employee: Rec<'employees'>
  employment?: Rec<'employments'> | null
  area: ProposalArea
  changes: Record<string, unknown>
  before?: Record<string, unknown>
  validFrom?: string | null
  until?: string | null
  language?: string | null
  /** false: the person may make the change at once; HR Core applies it as the app, since they may not write it themself. */
  needsApproval: boolean
  /** Who reads it instead of the HR of the area, e.g. only HR with the pay right when pay changes along. */
  readers?: string[]
}

/** Records a proposal; one per person, area and employment waits at a time. */
export async function createProposal(ctx: Ctx, p: NewProposal): Promise<Rec<'proposals'>> {
  const open = (await Promise.all((await listAll(ctx, 'proposals', { employee: p.employee.id, area: p.area, state: 'inApproval' })).map((o) => closeIfWithdrawn(ctx, o)))).filter((o) => o.state === 'inApproval')
  if (open.some((o) => (o.employment ?? null) === (p.employment?.id ?? null))) throw conflict('A change of this kind already waits for approval; withdraw it first')
  return ctx.db.collection('proposals').insert({
    employee: p.employee.id,
    employment: p.employment?.id ?? null,
    person: p.employee.account ?? null,
    requestedBy: ctx.user.id,
    area: p.area,
    validFrom: p.validFrom ?? null,
    until: p.until ?? null,
    changes: p.changes,
    before: p.before ?? {},
    language: proposalLanguage(p.language),
    readers: p.readers ?? (await proposalReaders(ctx, p.employee.id, p.area)),
    needsApproval: p.needsApproval,
    state: 'inApproval',
  })
}

/** A request withdrawn in the Approvals app (by whoever asked, or an approval admin) closes its proposal here once someone looks: HR Core has no trigger to spare for it. */
export async function closeIfWithdrawn(ctx: Ctx, p: Rec<'proposals'>): Promise<Rec<'proposals'>> {
  if (p.state !== 'inApproval' || !p.approval) return p
  const item = await approvals(ctx).get(p.approval).catch(() => null)
  if (item?.state !== 'withdrawn') return p
  return ctx.db.collection('proposals').transition(p.id, 'withdraw', { data: { decidedAt: new Date().toISOString(), decidedBy: typeof item.decidedBy === 'string' ? item.decidedBy : null, note: typeof item.note === 'string' ? item.note : null } }).catch(() => p)
}

/** A proposal as the Approvals app sees it, without writing: one withdrawn there shows as withdrawn. */
export async function asApprovalsSees(ctx: Ctx, p: Rec<'proposals'>): Promise<Rec<'proposals'>> {
  if (p.state !== 'inApproval' || !p.approval) return p
  const item = await approvals(ctx).get(p.approval).catch(() => null)
  return item?.state === 'withdrawn' ? { ...p, state: 'withdrawn' } : p
}
