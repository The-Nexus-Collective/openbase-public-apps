import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { choiceKey, packKey, PACKS } from '../rules/pack'
import { isBuiltIn, isGraded, MAX_OWN_SECTIONS, PLACEHOLDERS, SECTIONS, TEXT_LANGUAGES } from '../shared/references'
import { sectionOf } from './compose'
import { formats, quietly, text } from './hr'
import { invalid, listAll, notFound, requireHr } from './model'

const PLACEHOLDER = /\{\{\s*([A-Za-z]+)\s*\}\}/g

export const listModules = defineAction(
  app,
  {
    title: 'Text modules',
    description:
      'The text modules by section and language (O23, OPEN-268): the German pack’s graded ones per assessment section and grade and its choices per other section, with their dated version, and HR’s own modules and sections, for every legal entity or one. `asOf` is the day the pack was last checked against its sources (CP1). HR (references) only.',
    effect: 'read',
    input: {},
    output: { pack: f.json({ required: true }), choices: f.json({ required: true }), own: f.json({ required: true }), sections: f.json({ required: true }), asOf: f.date({ required: true }), version: f.string({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const de = PACKS.DE!
    const own = (await listAll(ctx, 'modules', {})).map((m) => ({ id: m.id, section: sectionOf(m), grade: m.grade ?? null, language: m.language, text: m.text, legalEntity: m.legalEntity ?? null, archived: Boolean(m.archived), version: m.version }))
    const sections = (await listAll(ctx, 'sections', {})).map((s) => ({ id: s.id, name: s.name, after: s.after, legalEntity: s.legalEntity ?? null, archived: Boolean(s.archived), version: s.version }))
    return {
      pack: de.modules.map((m) => ({ ...m, section: m.category, key: packKey(de, m) })),
      choices: de.choices.map((c) => ({ ...c, key: choiceKey(de, c) })),
      own,
      sections: sections.sort((a, b) => SECTIONS.indexOf(a.after) - SECTIONS.indexOf(b.after) || a.name.localeCompare(b.name)),
      asOf: de.asOf,
      version: de.version,
    }
  },
)

export const saveModule = defineAction(
  app,
  {
    title: 'Save a text module',
    description:
      'HR’s own text module for a section and language, for every legal entity or one (O23, OPEN-268). In an assessment section it is for one grade and wins over the pack’s; in any other section, HR’s own sections too, it is one more module to pick. Placeholders: {{name}}, {{firstName}}, {{lastName}}, {{start}}, {{end}}, {{jobTitle}}, {{legalEntity}}. Every change keeps a new version, so a reference stays traceable to the text it used. HR (references) only.',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 80 }),
      section: f.string({ required: true, maxLength: 80, description: `One of ${SECTIONS.join(', ')}, or the id of HR’s own section.` }),
      grade: f.number({ integer: true, min: 1, max: 5, description: 'Required in an assessment section; none elsewhere.' }),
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
    const graded = isGraded(input.section)
    if (graded && !input.grade) throw invalid('grade: a module of an assessment section is for one grade')
    if (!graded && !isBuiltIn(input.section) && !(await ctx.db.collection('sections').get(input.section))) throw invalid('section: one of the reference’s sections or HR’s own')
    const data = { section: input.section, category: null, grade: graded ? (input.grade ?? null) : null, language: input.language, text: input.text.trim(), legalEntity: input.legalEntity || null, country: 'DE', archived: false }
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
    description: 'Archives HR’s own module, or brings it back. In an assessment section the pack’s module is used again; elsewhere it is no longer offered, and a reference that picked it drafts without it. HR (references) only.',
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

export const saveSection = defineAction(
  app,
  {
    title: 'Save an own section',
    description:
      'HR’s own section of a reference (OPEN-268), e.g. further training: its name, which section of the reference it follows, for every legal entity or one. It is filled with HR’s own modules, picked per reference, never graded. Every change keeps a new version. HR (references) only.',
    effect: 'write',
    input: { id: f.string({ maxLength: 80 }), name: f.string({ required: true, maxLength: 120 }), after: f.enum(SECTIONS, { required: true }), legalEntity: f.string({ maxLength: 300 }) },
    output: { id: f.string({ required: true }), version: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!input.name.trim()) throw invalid('name: what the section is called')
    const rows = ctx.db.collection('sections')
    const data = { name: input.name.trim(), after: input.after, legalEntity: input.legalEntity || null, archived: false }
    if (!input.id) {
      if ((await listAll(ctx, 'sections', {})).filter((s) => !s.archived).length >= MAX_OWN_SECTIONS) throw invalid(`At most ${MAX_OWN_SECTIONS} own sections`)
      const made = await rows.insert(data)
      return { id: made.id, version: made.version }
    }
    const had = await rows.get(input.id)
    if (!had) throw notFound('Section')
    const saved = await rows.update(had.id, data, { expectedVersion: had.version })
    return { id: saved.id, version: saved.version }
  },
)

export const archiveSection = defineAction(
  app,
  {
    title: 'Archive an own section',
    description: 'Archives HR’s own section, or brings it back; an archived section is in no draft. HR (references) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), archived: f.boolean({ required: true }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('sections').get(input.id)
    if (!had) throw notFound('Section')
    return { id: (await ctx.db.collection('sections').update(had.id, { archived: input.archived }, { expectedVersion: had.version })).id }
  },
)

export const legalEntities = defineAction(
  app,
  {
    title: 'Legal entities',
    description: 'The legal entities HR Core shares, for HR’s own modules and sections of one legal entity. HR (references) only.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true, description: '[{ ref, name }]' }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const page = await quietly(() => formats(ctx).list('legal-entity@1', { limit: 100 }), { items: [], next: null })
    return { items: page.items.map((e) => ({ ref: e.ref, name: text(e.name) ?? e.ref })).sort((a, b) => a.name.localeCompare(b.name)) }
  },
)

export const finishSetup = defineAction(
  app,
  {
    title: 'Mark the setup done',
    description: 'HR marks the setup of HR References done (done: true), so the setup checklist in Settings no longer shows, or shows it again (false). HR (references) only.',
    effect: 'write',
    input: { done: f.boolean({ required: true, label: 'Done' }) },
    output: { done: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const rows = ctx.db.collection('setup')
    const [row] = await rows.list({ limit: 1 })
    const values = input.done ? { doneAt: new Date().toISOString() } : { doneAt: null }
    const saved = row ? await rows.update(row.id, values) : await rows.insert(values)
    return { done: Boolean(saved.doneAt) }
  },
)


/**
 * Whether HR Core has a person with an employment that the calling HR person reads: the first setup step, and what
 * the list waits for before HR can start a reference (HR Leave's first tester did not know HR Core needs people
 * first). Not installed, no people and no read right all answer false; one read, never a count.
 */
export const peopleReady = defineAction(
  app,
  {
    description: 'Whether HR Core has at least one person with an employment that the calling HR person may read (`people`). False while HR Core is not installed or has no people yet. HR (references) only.',
    effect: 'read',
    input: {},
    output: { people: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const page = await quietly(() => formats(ctx).list('employment@1', { limit: 1 }), { items: [], next: null })
    return { people: page.items.length > 0 }
  },
)
