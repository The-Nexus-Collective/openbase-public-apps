import { OpenBaseError } from '@openbase/app-sdk/server'
import { AI_MODEL } from '../openbase.app'
import { spendAiCall } from './ai'
import { editPage, pageById, refused, requireChange, requireUnlocked, type Ctx, type PageState } from './engine'
import { newPage } from './tree'

const PART_MAX = 6_000
const PAGE_MAX = 24_000
const ANSWER_MAX = 20_000

const SYSTEM =
  'You translate pages of a team workspace. Translate the text into the language named below and keep its Markdown exactly: headings, lists, tables, links, [[...]] page links, @[...](person:...) mentions, HTML comments, file: addresses, code and formulas stay as they are. Answer only with the translation, without a preface or a closing remark.'

export function partsOf(body: string, max = PART_MAX): string[] {
  const out: string[] = []
  let part = ''
  for (const para of body.split(/\n{2,}/)) {
    if (part && part.length + para.length + 2 > max) {
      out.push(part)
      part = ''
    }
    part = part ? `${part}\n\n${para}` : para
  }
  if (part) out.push(part)
  return out
}

async function translated(ctx: Ctx, language: string, text: string, what: string): Promise<string> {
  await spendAiCall(ctx)
  const answer = await ctx.ai.text({ model: AI_MODEL, system: SYSTEM, prompt: `Language: ${language}\n\n${what}:\n${text}`, maxTokens: 6_000 })
  return answer.text.trim().slice(0, ANSWER_MAX)
}

export async function translatePage(ctx: Ctx, page: PageState, input: { language: string; mode: 'copy' | 'replace' }): Promise<{ id: string; mode: 'copy' | 'replace' }> {
  const language = input.language.replace(/\s+/g, ' ').trim().slice(0, 40)
  if (!language) throw new OpenBaseError(422, 'invalid', 'Name the language to translate into', ['language'])
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be translated')
  if (page.kind !== 'page' && page.kind !== null) throw refused('not_a_page', 'Only a page is translated')
  const body = page.body.trim()
  if (!body) throw refused('empty_page', 'The page has no text to translate')
  if (body.length > PAGE_MAX) throw refused('page_too_long', `A page of up to ${PAGE_MAX} characters is translated at once; move part of it to another page`)
  if (input.mode === 'replace') {
    await requireChange(ctx, page)
    requireUnlocked(page)
  }
  const parts = partsOf(body)
  const title = (await translated(ctx, language, page.title, 'Title')).replace(/\s+/g, ' ').replace(/^#+\s*/, '').trim().slice(0, 300) || page.title
  const out: string[] = []
  for (const part of parts) out.push(await translated(ctx, language, part, 'Text'))
  const text = out.join('\n\n')
  if (input.mode === 'replace') {
    const now = (await pageById(ctx, page.id)) ?? page
    await editPage(ctx, now, { title, body: text })
    return { id: page.id, mode: 'replace' }
  }
  if (!page.parent) throw refused('no_place', 'The page sits nowhere a copy could go')
  const made = await newPage(ctx, { parent: page.parent, title })
  const parent = await pageById(ctx, page.parent)
  if (parent && (parent.kind === 'page' || (parent.kind === null && parent.parent))) await ctx.db.collection('pages').update(made.id, { unplaced: true })
  await editPage(ctx, (await pageById(ctx, made.id)) ?? made, { body: text })
  return { id: made.id, mode: 'copy' }
}
