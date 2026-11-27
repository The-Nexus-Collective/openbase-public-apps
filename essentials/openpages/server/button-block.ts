import { OpenBaseError } from '@openbase/app-sdk/server'
import type { ButtonStep, DatabaseSchema } from '../openbase.app'
import { canWrite, forbidden, notFound, pageById, refused, type Ctx } from './engine'
import { cleanStep, cleanVariables, runSteps, type Done, type Vars } from './buttons'
import { formulaValue } from './automation-values'
import { FormulaError } from './formula-error'

const STEPS_MAX = 10
const ANSWER_MAX = 500
const DATE = /^\d{4}-\d{2}-\d{2}$/
const BLOCK = /^[A-Za-z0-9_-]{1,64}$/
const NO_PROPERTIES: DatabaseSchema = { properties: [] }

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

export type BlockPress = { page: string; block: string; label?: string | null; steps?: unknown; variables?: unknown; confirm?: string | null; confirmed?: boolean; answers?: Record<string, unknown> | null; today?: string | null; press?: string | null }

export async function pressBlockButton(ctx: Ctx, input: BlockPress): Promise<Done> {
  if (!BLOCK.test(input.block)) throw invalid('Name the button block', ['block'])
  const page = await pageById(ctx, input.page)
  if (!page) throw notFound('Page')
  if (page.status !== 'active') throw refused('page_archived', 'The page is deleted')
  if (input.confirm && input.confirmed !== true) throw new OpenBaseError(409, 'confirm', input.confirm.slice(0, 300), ['confirmed'])
  if (input.steps !== undefined && input.steps !== null && (!Array.isArray(input.steps) || input.steps.length > STEPS_MAX)) throw invalid(`A button does up to ${STEPS_MAX} things`, ['steps'])
  const steps: ButtonStep[] = []
  for (const s of (input.steps as unknown[] | null | undefined) ?? []) steps.push(await cleanStep(ctx, NO_PROPERTIES, s))
  if (steps.some((s) => s.kind === 'icon') && (page.locked || !(await canWrite(ctx, page.id)))) throw forbidden('You may not change the icon of this page')
  const today = typeof input.today === 'string' && DATE.test(input.today) ? input.today : new Date().toISOString().slice(0, 10)
  const vars: Vars = {}
  for (const v of cleanVariables(NO_PROPERTIES, input.variables)) {
    if (v.kind === 'ask') {
      const given = (input.answers ?? {})[v.name]
      if (typeof given !== 'string' && typeof given !== 'number') throw invalid(`Answer ${v.name}`, [v.name])
      vars[v.name] = String(given).trim().slice(0, ANSWER_MAX)
    } else if (v.kind === 'today') vars[v.name] = today
    else if (v.kind === 'me') vars[v.name] = (await ctx.people.get(ctx.user.id).catch(() => null))?.name ?? ''
    else if (v.kind === 'formula') {
      try {
        const got = formulaValue({ schema: NO_PROPERTIES, row: null, vars }, v.formula ?? '')
        vars[v.name] = got === null ? '' : String(got)
      } catch (err) {
        throw invalid(`${v.name}: ${err instanceof Error ? err.message : 'the formula failed'}`, [v.name, ...(err instanceof FormulaError ? [err.key(v.name)] : [])])
      }
    } else vars[v.name] = page.title
  }
  const press = typeof input.press === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(input.press) ? input.press : crypto.randomUUID()
  const label = (typeof input.label === 'string' ? input.label.trim().slice(0, 100) : '') || 'Button'
  return runSteps(ctx, steps, { vars, today, record: page.id, title: page.title, label, key: (i) => `block-button:${page.id}:${input.block}:${press}:${i}`, values: async () => ({}) })
}
