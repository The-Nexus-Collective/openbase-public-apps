import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  checkTemplate,
  missingLocales,
  parseItems,
  parseMail,
  parseReminders,
  parseRules,
  parseTemplateSteps,
  parseTexts,
  type Group,
  type Item,
  type LibraryStep,
  type Mail,
  type Problem,
  type Reminders,
  type Template,
  type TemplateRule,
  type TemplateStep,
  type Texts,
} from '../engine'
import { ANCHORS, EXTRA_ROLES, KINDS, LOCALES, PLACEHOLDERS, type Kind } from '../shared/onboarding'
import { strings } from '../shared/strings'
import { neutralPack } from '../rules/neutral'
import { SIGN_DOCUMENTS, type SignDocument } from '../rules/onboarding'
import { PACKS } from '../rules/registry'
import { leaversAmong } from './hr'
import { conflict, invalid, isHr, listAll, notFound, requireHr, type Ctx, type Rec } from './model'
import { packsMissing, requiredFor } from './packs'
import { parseWelcome, type WelcomeMail } from './welcome'

/** Kinds HR may create; legal steps come only from a country pack (O10). */
const OWN_KINDS = KINDS.filter((k) => k !== 'legal') as [Kind, ...Kind[]]

export const toStep = (r: Rec<'library'>): LibraryStep => ({
  id: r.id,
  kind: r.kind,
  name: (r.name ?? {}) as Texts,
  items: (r.items ?? []) as Item[],
  ...(r.mail ? { mail: r.mail as Mail } : {}),
  ...(r.legal ? { legal: r.legal } : {}),
  ...(r.archived ? { archived: true } : {}),
})

export const toTemplate = (r: Rec<'templates'>): Template => ({
  id: r.id,
  name: (r.name ?? {}) as Texts,
  position: r.position,
  rules: (r.rules ?? []) as TemplateRule[],
  steps: (r.steps ?? []) as TemplateStep[],
  reminders: (r.reminders ?? undefined) as Reminders | undefined,
  ...(r.archived ? { archived: true } : {}),
  revision: r.version,
})

export const toGroup = (r: Rec<'groups'>): Group => ({ id: r.id, name: (r.name ?? {}) as Texts, members: r.members ?? [] })

export async function loadSetup(ctx: Ctx) {
  const [library, templates, groups] = await Promise.all([listAll(ctx, 'library'), listAll(ctx, 'templates'), listAll(ctx, 'groups')])
  return {
    library: new Map(library.map((r) => [r.id, toStep(r)])),
    templates: templates.map(toTemplate),
    dropped: new Map(templates.map((t) => [t.id, new Map(Object.entries((t.dropped ?? {}) as Record<string, string>))])),
    groups: new Map(groups.map((r) => [r.id, toGroup(r)])),
  }
}

/** The setup check of one template (§1.1), with the app's languages and placeholders. */
export function problemsOf(template: Template, setup: Awaited<ReturnType<typeof loadSetup>>, gone?: ReadonlySet<string>): Problem[] {
  const countries = [...new Set(template.rules.map((r) => r.country).filter((c): c is string => !!c))]
  return [
    ...checkTemplate({
      template,
      library: setup.library,
      groups: setup.groups,
      locales: LOCALES,
      placeholders: new Set(PLACEHOLDERS),
      required: requiredFor(countries, setup.library),
      dropped: setup.dropped.get(template.id),
      ...(gone ? { gone } : {}),
    }),
    ...packsMissing(countries, setup.library).map((country) => ({ code: 'onb.pack.missing', template: template.id, data: { country } })),
    ...welcomeProblems(template, setup.library),
  ]
}

/** A welcome's texts in every language (§12.2), as the engine checks a mail step's: the subject, the body, its own sections. */
function welcomeProblems(template: Template, library: Map<string, LibraryStep>): Problem[] {
  const out: Problem[] = []
  for (const ts of template.steps) {
    const step = library.get(ts.step)
    if (step?.kind !== 'welcome' || !step.mail) continue
    const mail = step.mail as WelcomeMail
    for (const locale of missingLocales(mail.subject, LOCALES)) out.push({ code: 'engine.mail.subject', template: template.id, step: ts.key, locale })
    const bodies = [mail.body, ...(mail.sections ?? []).flatMap((x) => (x.kind === 'custom' ? [x.heading ?? {}, x.body ?? {}] : []))]
    for (const locale of new Set(bodies.flatMap((b) => missingLocales(b, LOCALES)))) out.push({ code: 'engine.mail.body', template: template.id, step: ts.key, locale })
  }
  return out
}

/** Problems that make a template unusable: they refuse the save. The rest (missing languages, empty groups) HR sees in the setup check. */
const BLOCKING = new Set(['engine.step.missing', 'engine.step.duplicate', 'engine.step.after', 'engine.group.missing', 'engine.legal.dropped', 'engine.mail.missing'])

export const saveStep = defineAction(
  app,
  {
    title: 'Save a step',
    description:
      'Saves a step of the library (§1.2): its kind (general, mail, sign, welcome, guest), its name in every language, its items (text, document, checkbox, text field, URL, upload, date, choice, HR Core detail) and for a mail step its mode, subject, body and recipients. Templates use it with their own responsible people and deadline. Legal steps come only from a country pack. HR (onboarding) only.',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 80, label: 'Step', description: 'Empty for a new step.' }),
      kind: f.enum(OWN_KINDS, { required: true, label: 'Kind' }),
      name: f.json({ required: true, label: 'Name', description: '{ en, de, pl, nb }' }),
      items: f.json({ label: 'Items' }),
      mail: f.json({ label: 'Mail', description: '{ mode, subject, body, to } for a mail step; a welcome adds its sections: [{ kind: account, location, team, buddy or custom, heading, body, contact }].' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = parseTexts(input.name, 'name')
    const items = parseItems(input.items)
    // A welcome carries its sections with the mail (§12.2); other mail steps the engine's mail alone.
    const mail = input.kind === 'welcome' ? parseWelcome(input.mail) : parseMail(input.mail, 'mail', EXTRA_ROLES)
    const issues = [...name.issues, ...items.issues, ...mail.issues]
    if ((input.kind === 'mail' || input.kind === 'welcome') && !mail.value && !mail.issues.length) issues.push('mail: a mail step needs its mode, subject, body and recipients')
    if (input.kind === 'sign') {
      // O11, the packs' form rules: a document to sign names its template and what it is; one that needs paper in
      // every country (a fixed term, a non-compete) is never e-signed.
      const template = items.value.find((i) => i.key === 'template' && i.type === 'document')?.target
      const what = items.value.find((i) => i.key === 'documentType' && i.type === 'document')?.target as SignDocument | undefined
      if (!template) issues.push('items: a "template" document item naming the template to sign')
      if (!what || !(SIGN_DOCUMENTS as readonly string[]).includes(what)) issues.push(`items: a "documentType" document item, one of ${SIGN_DOCUMENTS.join(', ')}`)
      else if ([...Object.values(PACKS), neutralPack].every((p) => p.formOf(what) !== 'simple')) issues.push(`documentType: a ${what} needs paper and a handwritten signature; it is never sent for e-signing (print it, sign it, upload the scan into a general step)`)
    }
    if (issues.length) throw invalid('The step is incomplete', issues)
    const data = { kind: input.kind, name: name.value, items: items.value, mail: mail.value }
    const rows = ctx.db.collection('library')
    if (!input.id) return { id: (await rows.insert({ ...data, archived: false })).id }
    const had = await rows.get(input.id)
    if (!had) throw notFound('Step')
    if (had.legal) throw conflict('A legal step comes from a country pack; HR changes it only by leaving it out of a template with a reason')
    return { id: (await rows.update(had.id, data, { expectedVersion: had.version })).id }
  },
)

export const archiveStep = defineAction(
  app,
  {
    title: 'Archive a step',
    description: 'Archives a library step, or brings it back. An archived step is offered to no new template; runs keep their copies, and templates using it show it in the setup check. HR (onboarding) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), archived: f.boolean({ required: true }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('library').get(input.id)
    if (!had) throw notFound('Step')
    return { id: (await ctx.db.collection('library').update(had.id, { archived: input.archived }, { expectedVersion: had.version })).id }
  },
)

export const saveGroup = defineAction(
  app,
  {
    title: 'Save a group',
    description: 'Saves a group of people (the IT team, the office team) by name in every language, with its members. A group may be responsible for steps and receive mails; every member gets the task and one completing it is enough (§1.3). HR (onboarding) only.',
    effect: 'write',
    input: { id: f.string({ maxLength: 80 }), name: f.json({ required: true }), members: f.people({ label: 'Members' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = parseTexts(input.name, 'name')
    if (name.issues.length) throw invalid('The group is incomplete', name.issues)
    const data = { name: name.value, members: [...new Set(input.members ?? [])] }
    const rows = ctx.db.collection('groups')
    if (!input.id) return { id: (await rows.insert(data)).id }
    const had = await rows.get(input.id)
    if (!had) throw notFound('Group')
    return { id: (await rows.update(had.id, data, { expectedVersion: had.version })).id }
  },
)

export const deleteGroup = defineAction(
  app,
  {
    title: 'Delete a group',
    description: 'Deletes a group no template and no step names. HR (onboarding) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }) },
    output: { deleted: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const setup = await loadSetup(ctx)
    if (!setup.groups.has(input.id)) throw notFound('Group')
    const names = (list: { role: string; ref?: string }[] | undefined) => (list ?? []).some((r) => r.role === 'group' && r.ref === input.id)
    const usedBy = setup.templates.filter((t) => t.steps.some((s) => names(s.responsible as never)) || t.steps.some((s) => names(setup.library.get(s.step)?.mail?.to as never)))
    if (usedBy.length) throw conflict('Templates still name this group', usedBy.map((t) => t.id))
    await ctx.db.collection('groups').delete(input.id)
    return { deleted: true }
  },
)

export const saveTemplate = defineAction(
  app,
  {
    title: 'Save a template',
    description:
      'Saves a template (§1.4, §7): its name in every language, its order, its rules (legal entity, country, relationship, location, team; the first template with a matching rule is given to a new run, O7), its steps in order with responsible people, deadline, the steps each waits for and whether it blocks "Ready to start", its reminders (days before, then every n days while overdue, O14) and the legal steps it leaves out with a reason (O10). Every save raises its revision; open runs change only when HR applies it (O9). Refuses steps that do not exist, duplicate keys and legal steps left out without a reason; answers the rest of the setup check. HR (onboarding) only.',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 80 }),
      name: f.json({ required: true }),
      position: f.number({ integer: true, min: 0, max: 100_000 }),
      rules: f.json(),
      steps: f.json({ required: true }),
      reminders: f.json(),
      dropped: f.json({ description: '{ [libraryStep]: reason } for legal steps left out on purpose.' }),
    },
    output: { id: f.string({ required: true }), revision: f.number({ required: true }), problems: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = parseTexts(input.name, 'name')
    const rules = parseRules(input.rules)
    const steps = parseTemplateSteps(input.steps, { anchors: ANCHORS, extraRoles: EXTRA_ROLES })
    const reminders = parseReminders(input.reminders)
    const dropped: Record<string, string> = {}
    const issues = [...name.issues, ...rules.issues, ...steps.issues, ...reminders.issues]
    if (input.dropped !== undefined && input.dropped !== null) {
      if (typeof input.dropped !== 'object' || Array.isArray(input.dropped)) issues.push('dropped: { step: reason }')
      else for (const [k, v] of Object.entries(input.dropped as Record<string, unknown>)) {
        if (typeof v !== 'string' || v.length > 1000) issues.push(`dropped.${k}: a reason of at most 1000 characters`)
        else if (v.trim()) dropped[k] = v.trim()
      }
    }
    if (issues.length) throw invalid('The template is incomplete', issues)
    const setup = await loadSetup(ctx)
    const rows = ctx.db.collection('templates')
    const had = input.id ? await rows.get(input.id) : null
    if (input.id && !had) throw notFound('Template')
    const position = input.position ?? had?.position ?? Math.max(-1, ...setup.templates.map((t) => t.position)) + 1
    const draft: Template = { id: had?.id ?? 'new', name: name.value, position, rules: rules.value, steps: steps.value, reminders: reminders.value, revision: (had?.version ?? 0) + 1 }
    setup.dropped.set(draft.id, new Map(Object.entries(dropped)))
    const problems = problemsOf(draft, setup)
    const blocking = problems.filter((p) => BLOCKING.has(p.code))
    if (blocking.length) throw invalid('The template cannot be used', blocking.map((p) => `${p.step ?? p.template}: ${p.code}`))
    const data = { name: name.value, position, rules: rules.value, steps: steps.value, reminders: reminders.value, dropped }
    const saved = had ? await rows.update(had.id, data, { expectedVersion: had.version }) : await rows.insert({ ...data, archived: false })
    return { id: saved.id, revision: saved.version, problems: problems.map((p) => (p.template === 'new' ? { ...p, template: saved.id } : p)) }
  },
)

export const copyTemplate = defineAction(
  app,
  {
    title: 'Copy a template',
    description: 'Copies a template with its steps, rules left out so the copy is picked only by hand until HR gives it rules. Its name ends in "(copy)" in every language. HR (onboarding) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('templates').get(input.id)
    if (!had) throw notFound('Template')
    const suffix = strings.byLanguage('copySuffix')
    const name = Object.fromEntries(Object.entries((had.name ?? {}) as Texts).map(([l, t]) => [l, `${t} ${suffix[l as keyof typeof suffix] ?? suffix.en}`]))
    const all = await listAll(ctx, 'templates')
    const copy = await ctx.db.collection('templates').insert({
      name,
      position: Math.max(...all.map((t) => t.position)) + 1,
      rules: [],
      steps: had.steps,
      reminders: had.reminders,
      dropped: had.dropped,
      archived: false,
    })
    return { id: copy.id }
  },
)

export const archiveTemplate = defineAction(
  app,
  {
    title: 'Archive a template',
    description: 'Archives a template, or brings it back. An archived template is given to no new run; open runs keep their copied steps (§1.4). HR (onboarding) only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 80 }), archived: f.boolean({ required: true }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const had = await ctx.db.collection('templates').get(input.id)
    if (!had) throw notFound('Template')
    return { id: (await ctx.db.collection('templates').update(had.id, { archived: input.archived }, { expectedVersion: had.version })).id }
  },
)

export const setupCheck = defineAction(
  app,
  {
    title: 'Check the setup',
    description: 'The setup check of every template that is not archived (§1.1): steps without items, mails without a text in every language or without recipients, unknown placeholders, empty groups, archived steps still used. Each finding has a code shown in the reader’s language. HR (onboarding) only.',
    effect: 'read',
    input: {},
    output: { problems: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const setup = await loadSetup(ctx)
    const gone = await leaversAmong(ctx, [...setup.groups.values()].flatMap((g) => g.members))
    return { problems: setup.templates.filter((t) => !t.archived).flatMap((t) => problemsOf(t, setup, gone)) }
  },
)

export const myAccess = defineAction(
  app,
  { description: 'Whether the caller is HR for onboarding (workspace admins and the role), so the screens show the setup.', effect: 'read', input: {}, output: { hr: f.boolean({ required: true }) } },
  async (_input, ctx) => ({ hr: await isHr(ctx) }),
)
