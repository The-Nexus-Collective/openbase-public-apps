import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { packKey, PACKS } from '../rules/pack'
import { CATEGORIES, PLACEHOLDERS, TEXT_LANGUAGES } from '../shared/references'
import { invalid, listAll, notFound, requireHr } from './model'

const PLACEHOLDER = /\{\{\s*([A-Za-z]+)\s*\}\}/g

export const listModules = defineAction(
  app,
  {
    title: 'Text modules',
    description: 'The text modules by category, grade and language (O23): the German pack’s with their dated version, and HR’s own, for every legal entity or one; an own module wins over the pack’s. Whether a lawyer reviewed the pack (CP1). HR (references) only.',
    effect: 'read',
    input: {},
    output: { pack: f.json({ required: true }), own: f.json({ required: true }), reviewed: f.boolean({ required: true }), version: f.string({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const de = PACKS.DE!
    const own = (await listAll(ctx, 'modules', {})).map((m) => ({ id: m.id, category: m.category, grade: m.grade, language: m.language, text: m.text, legalEntity: m.legalEntity ?? null, archived: Boolean(m.archived), version: m.version }))
    return { pack: de.modules.map((m) => ({ ...m, key: packKey(de, m) })), own, reviewed: Boolean(de.reviewed), version: de.version }
  },
)

export const saveModule = defineAction(
  app,
  {
    title: 'Save a text module',
    description: 'HR’s own text module for a category, grade and language, for every legal entity or one (O23); it wins over the pack’s. Placeholders: {{name}}, {{firstName}}, {{lastName}}, {{start}}, {{end}}, {{jobTitle}}, {{legalEntity}}. Every change keeps a new version, so a reference stays traceable to the text it used. HR (references) only.',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 80 }),
      category: f.enum(CATEGORIES, { required: true }),
      grade: f.number({ required: true, integer: true, min: 1, max: 5 }),
      language: f.enum(TEXT_LANGUAGES, { required: true }),
      text: f.text({ required: true, maxLength: 2000 }),
      legalEntity: f.string({ maxLength: 300 }),
    },
    output: { id: f.string({ required: true }), version: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const unknown = [...input.text.matchAll(PLACEHOLDER)].map((m) => m[1] as string).filter((p) => !(PLACEHOLDERS as readonly string[]).includes(p))
    if (!input.text.trim() || unknown.length) throw invalid('The module’s text is empty or uses unknown placeholders', unknown)
    const data = { category: input.category, grade: input.grade, language: input.language, text: input.text.trim(), legalEntity: input.legalEntity ?? null, country: 'DE', archived: false }
    const rows = ctx.db.collection('modules')
    if (!input.id) {
      const made = await rows.insert(data)
      return { id: made.id, version: made.version }
    }
    const had = await rows.get(input.id)
    if (!had) throw notFound('Module')
    const saved = await rows.update(had.id, data, { expectedVersion: had.version })
    return { id: saved.id, version: saved.version }
  },
)

export const archiveModule = defineAction(
  app,
  {
    title: 'Archive a text module',
    description: 'Archives HR’s own module, or brings it back; the pack’s module is used again. HR (references) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), archived: f.boolean({ required: true }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('modules').get(input.id)
    if (!had) throw notFound('Module')
    return { id: (await ctx.db.collection('modules').update(had.id, { archived: input.archived }, { expectedVersion: had.version })).id }
  },
)
