import type { Block, Inline, StyledText, TableContent } from '../shared/blocks/types'
import { notFound, pageById, pageState, refused, requireChange, type Ctx, type PageState } from './engine'

export type Variables = { today: string; me: { id: string; label: string } }

const DAY = /^\d{4}-\d{2}-\d{2}$/
const TOKEN = /(?<![\w@])@(today|me)(?![\w@])/g

export async function variablesFor(ctx: Ctx, today: string | null | undefined): Promise<Variables> {
  const day = typeof today === 'string' && DAY.test(today) ? today : new Date().toISOString().slice(0, 10)
  const me = await ctx.people.get(ctx.user.id).catch(() => null)
  return { today: day, me: { id: ctx.user.id, label: me?.name ?? '' } }
}

const swap = (text: string, vars: Variables) => text.replace(TOKEN, (all, name: string) => (name === 'today' ? vars.today : vars.me.label || all))

export const fillPlain = (text: string, vars: Variables) =>
  text
    .split(/(`[^`\n]*`)/)
    .map((part) => (part.startsWith('`') && part.endsWith('`') && part.length > 1 ? part : swap(part, vars)))
    .join('')

export const fillTitle = (title: string, vars: Variables) => fillPlain(title, vars).slice(0, 300)

function fillText(node: StyledText, vars: Variables): Inline[] {
  if (node.styles.code) return [node]
  const out: Inline[] = []
  let last = 0
  for (const m of node.text.matchAll(TOKEN)) {
    if (m.index > last) out.push({ type: 'text', text: node.text.slice(last, m.index), styles: node.styles })
    if (m[1] === 'today') out.push({ type: 'text', text: vars.today, styles: node.styles })
    else if (vars.me.label) out.push({ type: 'personMention', props: { id: vars.me.id, label: vars.me.label } })
    else out.push({ type: 'text', text: m[0], styles: node.styles })
    last = m.index + m[0].length
  }
  if (!out.length) return [node]
  if (last < node.text.length) out.push({ type: 'text', text: node.text.slice(last), styles: node.styles })
  return out
}

function fillInline(content: Inline[], vars: Variables): Inline[] {
  return content.flatMap((node): Inline[] => {
    if (node.type === 'text') return fillText(node, vars)
    if (node.type === 'link') return [{ ...node, content: node.content.map((t) => (t.styles.code ? t : { ...t, text: swap(t.text, vars) })) }]
    return [node]
  })
}

function fillTable(table: TableContent, vars: Variables): TableContent {
  return { ...table, rows: table.rows.map((row) => ({ cells: row.cells.map((cell) => ({ ...cell, content: fillInline(cell.content, vars) })) })) }
}

export function fillBlocks(blocks: Block[], vars: Variables): Block[] {
  return blocks.map((b) => {
    const content = b.type === 'codeBlock' ? b.content : Array.isArray(b.content) ? fillInline(b.content, vars) : b.content && b.content.type === 'tableContent' ? fillTable(b.content, vars) : b.content
    return { ...b, ...(content === undefined ? {} : { content }), children: fillBlocks(b.children, vars) }
  })
}

export async function setTemplate(ctx: Ctx, page: PageState, on: boolean): Promise<PageState> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page is not a template')
  if (page.kind === 'space' || page.kind === 'database') throw refused('not_a_template', 'Spaces and databases are not templates; mark a page or a row')
  await requireChange(ctx, page)
  const updated = await ctx.db.collection('pages').update(page.id, { template: on ? true : null })
  if (page.kind === 'row') {
    const [cell] = await ctx.db.collection('cells').list({ where: { page: page.id }, limit: 1 })
    if (cell) await ctx.db.collection('cells').update(cell.id, { template: on ? true : null })
  }
  return pageState(updated)
}

export async function templateById(ctx: Ctx, id: string): Promise<PageState> {
  const page = await pageById(ctx, id)
  if (!page || page.status !== 'active' || !page.template || page.kind === 'row') throw notFound('Template')
  return page
}

export type TemplateLink = { id: string; title: string; icon: string | null; space: string | null }

const TEMPLATES_READ = 200

export async function templatesOf(ctx: Ctx): Promise<TemplateLink[]> {
  const rows = await ctx.db.collection('pages').list({ where: { template: true, status: 'active' }, orderBy: { field: 'title', direction: 'asc' }, limit: TEMPLATES_READ })
  return Promise.all(
    rows
      .filter((r) => r.kind !== 'row')
      .map(async (r) => {
        const path = await ctx.db.collection('pages').path(r.id)
        return { id: r.id, title: r.title, icon: r.icon ?? null, space: path[0]?.id ?? null }
      }),
  )
}

export async function rowTemplatesOf(ctx: Ctx, database: string): Promise<{ id: string; title: string; icon: string | null }[]> {
  const rows = await ctx.db.collection('pages').list({ where: { parent: database, kind: 'row', template: true, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 })
  return rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon ?? null }))
}
