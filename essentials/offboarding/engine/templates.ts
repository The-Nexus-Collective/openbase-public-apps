// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.
import { dueDate, type Anchors } from './deadlines'
import { isAnswerPlaceholder, missingLocales, placeholdersOf } from './texts'
import type { Day, Group, LibraryStep, Problem, Responsible, RunFacts, RunStep, Template, TemplateRule, TemplateStep } from './types'

/** Whether every fact a rule names equals the run's; a rule naming nothing matches every run. */
export function ruleMatches(rule: TemplateRule, facts: RunFacts): boolean {
  return (Object.keys(rule) as (keyof TemplateRule)[]).every((k) => {
    const want = rule[k]
    return want === null || want === undefined || want === '' || (k === 'country' ? String(facts[k] ?? '').toUpperCase() === want.toUpperCase() : facts[k] === want)
  })
}

/**
 * The template a new run gets (O7): templates in their order, the first with a
 * matching rule wins. Templates without rules are only picked by hand.
 */
export function pickTemplate<T extends Pick<Template, 'position' | 'rules' | 'archived'>>(templates: readonly T[], facts: RunFacts): T | null {
  const live = templates.filter((t) => !t.archived).sort((a, b) => a.position - b.position)
  return live.find((t) => t.rules.some((r) => ruleMatches(r, facts))) ?? null
}

/** The run's own copy of one template step (O9), due from the run's anchors. */
export function copyStep(ts: TemplateStep, library: ReadonlyMap<string, LibraryStep>, anchors: Anchors, holidays?: ReadonlySet<Day>): RunStep | null {
  const step = library.get(ts.step)
  if (!step) return null
  return {
    key: ts.key,
    step: step.id,
    kind: step.kind,
    name: step.name,
    items: step.items,
    ...(step.mail ? { mail: step.mail } : {}),
    ...(step.legal ? { legal: step.legal } : {}),
    responsible: ts.responsible,
    deadline: ts.deadline,
    ...(ts.after?.length ? { after: ts.after } : {}),
    ...(ts.blocks ? { blocks: true } : {}),
    due: dueDate(ts.deadline, anchors, holidays),
    state: 'open',
  }
}

/** Every step of a template copied for a new run (O9). Steps whose library step is gone are left out. */
export function copyTemplate(template: Pick<Template, 'steps'>, library: ReadonlyMap<string, LibraryStep>, anchors: Anchors, holidays?: ReadonlySet<Day>): RunStep[] {
  return template.steps.map((ts) => copyStep(ts, library, anchors, holidays)).filter((s): s is RunStep => s !== null)
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export type TemplateChange = {
  /** Steps the template gained, to add to the run. */
  add: RunStep[]
  /** Open steps whose copy differs from the template now: the new copy, keeping its answers. */
  update: RunStep[]
  /** Open steps the template no longer has. */
  remove: string[]
  /** Of `remove`, the legal steps: removing them needs a reason (O10). */
  legal: string[]
}

/**
 * What "apply to open runs" changes in one run (O9): done and skipped steps never
 * change, and steps HR changed for this run alone (`own`) are left as they are.
 */
export function templateChange(
  run: readonly RunStep[],
  template: Pick<Template, 'steps'>,
  library: ReadonlyMap<string, LibraryStep>,
  anchors: Anchors,
  own: ReadonlySet<string> = new Set(),
  holidays?: ReadonlySet<Day>,
): TemplateChange {
  const byKey = new Map(run.map((s) => [s.key, s]))
  const wanted = new Set(template.steps.map((s) => s.key))
  const add: RunStep[] = []
  const update: RunStep[] = []
  for (const ts of template.steps) {
    const copy = copyStep(ts, library, anchors, holidays)
    if (!copy) continue
    const had = byKey.get(ts.key)
    if (!had) {
      add.push(copy)
      continue
    }
    if (had.state !== 'open' || own.has(had.key)) continue
    const next: RunStep = { ...copy, ...(had.answers ? { answers: had.answers } : {}) }
    const { answers: _a, reason: _r, ...left } = had
    const { answers: _b, ...right } = next
    if (!same(left, right)) update.push(next)
  }
  const remove = run.filter((s) => s.state === 'open' && !wanted.has(s.key) && !own.has(s.key)).map((s) => s.key)
  return { add, update, remove, legal: remove.filter((k) => !!byKey.get(k)?.legal) }
}

/** Steps that must stay in a template: the legal steps a country pack adds for its country (O10). */
export type Required = { step: string; code: string }

/**
 * The setup check run when HR saves a template (§1.1): it has steps, every general
 * step has items, every mail has its subject and body in every language and
 * names recipients, groups have members who have not left, placeholders are known, `after` names
 * steps of the template, and a legal step the pack requires is not dropped
 * without a reason.
 */
export function checkTemplate(input: {
  template: Pick<Template, 'id' | 'name' | 'steps'>
  library: ReadonlyMap<string, LibraryStep>
  groups: ReadonlyMap<string, Pick<Group, 'members'>>
  locales: readonly string[]
  placeholders: ReadonlySet<string>
  required?: readonly Required[]
  /** Legal steps HR left out on purpose, by library step, with the reason kept (O10). */
  dropped?: ReadonlyMap<string, string>
  /** People who left (the app asks HR Core); a group of only them is reported. */
  gone?: ReadonlySet<string>
}): Problem[] {
  const { template, library, groups, locales, placeholders } = input
  const out: Problem[] = []
  const t = template.id
  for (const locale of missingLocales(template.name, locales)) out.push({ code: 'engine.template.name', template: t, locale })
  if (!template.steps.length) out.push({ code: 'engine.template.empty', template: t })
  const keys = new Set<string>()
  for (const ts of template.steps) {
    if (keys.has(ts.key)) out.push({ code: 'engine.step.duplicate', template: t, step: ts.key })
    keys.add(ts.key)
  }
  // A mail may name the answers of the template's other steps, e.g. `{{laptop.serial}}`.
  const answerSteps = template.steps.flatMap((x) => {
    const lib = library.get(x.step)
    return lib ? [{ key: x.key, items: lib.items }] : []
  })
  for (const ts of template.steps) {
    const step = library.get(ts.step)
    if (!step) {
      out.push({ code: 'engine.step.missing', template: t, step: ts.key })
      continue
    }
    if (step.archived) out.push({ code: 'engine.step.archived', template: t, step: ts.key })
    if (!ts.responsible.length && !(step.kind === 'mail' && step.mail?.mode === 'onDue')) out.push({ code: 'engine.step.noResponsible', template: t, step: ts.key })
    for (const r of [...ts.responsible, ...(step.mail?.to ?? [])]) problemsOfResponsible(r, groups, input.gone).forEach((code) => out.push({ code, template: t, step: ts.key }))
    for (const a of ts.after ?? []) if (!keys.has(a) || a === ts.key) out.push({ code: 'engine.step.after', template: t, step: ts.key, data: { after: a } })
    if ((step.kind === 'general' || step.kind === 'legal') && !step.items.length) out.push({ code: 'engine.step.noItems', template: t, step: ts.key })
    for (const item of step.items) {
      for (const locale of missingLocales(item.label, locales)) out.push({ code: 'engine.item.label', template: t, step: ts.key, item: item.key, locale })
      if (item.type === 'choice' && !(item.options ?? []).length) out.push({ code: 'engine.item.noOptions', template: t, step: ts.key, item: item.key })
    }
    if (step.kind === 'mail') {
      if (!step.mail) out.push({ code: 'engine.mail.missing', template: t, step: ts.key })
      else {
        if (!step.mail.to.length) out.push({ code: 'engine.mail.noRecipients', template: t, step: ts.key })
        for (const locale of missingLocales(step.mail.subject, locales)) out.push({ code: 'engine.mail.subject', template: t, step: ts.key, locale })
        for (const locale of missingLocales(step.mail.body, locales)) out.push({ code: 'engine.mail.body', template: t, step: ts.key, locale })
        for (const p of new Set([...Object.values(step.mail.subject), ...Object.values(step.mail.body)].flatMap((s) => placeholdersOf(s ?? '')))) {
          if (!placeholders.has(p) && !isAnswerPlaceholder(p, answerSteps)) out.push({ code: 'engine.mail.placeholder', template: t, step: ts.key, data: { placeholder: p } })
        }
      }
    }
  }
  const present = new Set(template.steps.map((s) => s.step))
  for (const r of input.required ?? []) {
    if (!present.has(r.step) && !input.dropped?.get(r.step)?.trim()) out.push({ code: 'engine.legal.dropped', template: t, step: r.step, data: { code: r.code } })
  }
  return out
}

function problemsOfResponsible(r: Responsible, groups: ReadonlyMap<string, Pick<Group, 'members'>>, gone: ReadonlySet<string> = new Set()): string[] {
  if (r.role !== 'group') return []
  const g = groups.get(r.ref)
  if (!g) return ['engine.group.missing']
  if (!g.members.length) return ['engine.group.empty']
  return g.members.some((p) => !gone.has(p)) ? [] : ['engine.group.left']
}
