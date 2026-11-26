import { OpenBaseError } from '@openbase/app-sdk/server'
import { notFound, type Ctx } from './engine'

const MOST_SKILLS = 50

export type AiSkill = { id: string; name: string; prompt: string }

const invalid = (message: string, issues: string[]) => new OpenBaseError(422, 'invalid', message, issues)

export async function skillsOf(ctx: Ctx): Promise<AiSkill[]> {
  const rows = await ctx.db.collection('aiSkills').list({ where: { person: ctx.user.id }, orderBy: { field: 'name', direction: 'asc' }, limit: MOST_SKILLS })
  return rows.map((r) => ({ id: r.id, name: r.name, prompt: r.prompt }))
}

export async function saveSkill(ctx: Ctx, input: { id?: string | null; name: string; prompt: string }): Promise<AiSkill> {
  const name = input.name.replace(/\s+/g, ' ').trim().slice(0, 80)
  const prompt = input.prompt.trim().slice(0, 1_000)
  if (!name) throw invalid('Name the skill', ['name'])
  if (!prompt) throw invalid('Say what the skill does', ['prompt'])
  const col = ctx.db.collection('aiSkills')
  if (input.id) {
    const found = await col.get(input.id)
    if (!found || found.person !== ctx.user.id) throw notFound('Skill')
    const saved = await col.update(found.id, { name, prompt })
    return { id: saved.id, name: saved.name, prompt: saved.prompt }
  }
  if ((await col.count({ person: ctx.user.id })) >= MOST_SKILLS) throw new OpenBaseError(409, 'conflict', `At most ${MOST_SKILLS} skills`, ['too_many_skills'])
  const made = await col.insert({ person: ctx.user.id, name, prompt })
  return { id: made.id, name: made.name, prompt: made.prompt }
}

export async function deleteSkill(ctx: Ctx, id: string): Promise<{ deleted: string }> {
  const col = ctx.db.collection('aiSkills')
  const found = await col.get(id)
  if (!found || found.person !== ctx.user.id) throw notFound('Skill')
  await col.delete(found.id)
  return { deleted: found.id }
}
