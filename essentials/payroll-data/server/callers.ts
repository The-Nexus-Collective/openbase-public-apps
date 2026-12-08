import { forbidden, hasRole, invalid, notFound, requireAdmin, type Ctx } from './model'

/** The HR-only contracts and the list on `connections` naming the apps a payroll admin lets call each as themselves. */
export const CALLER_LISTS = { 'payroll-exit@1': 'exitReaders', 'payroll-proposal@1': 'proposers' } as const
export type CallerContract = keyof typeof CALLER_LISTS

const listOf = async (ctx: Ctx, contract: CallerContract): Promise<{ id: string | null; apps: string[] }> => {
  const [row] = await ctx.db.collection('connections').list({ limit: 1 })
  return { id: row?.id ?? null, apps: [...(row?.[CALLER_LISTS[contract]] ?? [])] }
}

/** An app calling as itself only while a payroll admin named it for the contract; the platform checks `callers` for calls through it, an app reaching the action otherwise is held to the same list. */
export async function requireNamedApp(ctx: Ctx, contract: CallerContract, refusal: (app: string) => string): Promise<void> {
  const asking = ctx.user.app
  if (!asking) return
  if (!(await listOf(ctx, contract)).apps.includes(asking.id)) throw forbidden(refusal(asking.name))
}

/** Names an app for the contract, or takes it back. Payroll admins only. */
export async function allowFor(ctx: Ctx, contract: CallerContract, app: string, allowed: boolean): Promise<string[]> {
  await requireAdmin(ctx)
  if (allowed && !(await ctx.apps.list().catch(() => [])).some((a) => a.id === app)) throw notFound('App')
  const field = CALLER_LISTS[contract]
  const now = await listOf(ctx, contract)
  const apps = (allowed ? [...new Set([...now.apps, app])] : now.apps.filter((a) => a !== app)).slice(0, 20)
  const connections = ctx.db.collection('connections')
  const saved = now.id ? await connections.update(now.id, { [field]: apps }) : await connections.insert({ [field]: apps })
  return [...(saved[field] ?? [])]
}

/** The apps of the workspace, those asking for the contract first, with whether a payroll admin named them. Payroll roles only. */
export async function appsFor(ctx: Ctx, contract: CallerContract): Promise<{ id: string; name: string; asks: boolean; allowed: boolean }[]> {
  if (!(await hasRole(ctx, 'payroll'))) throw invalid('Only the payroll roles see this')
  const allowed = new Set((await listOf(ctx, contract)).apps)
  const apps = await ctx.apps.list().catch(() => [])
  return apps
    .map((a) => ({ id: a.id, name: a.name, asks: (a.asks ?? []).includes(contract), allowed: allowed.has(a.id) }))
    .filter((a) => a.asks || a.allowed)
    .sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name))
}
