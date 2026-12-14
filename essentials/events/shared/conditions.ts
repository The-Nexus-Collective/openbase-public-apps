import type { Answers, Question } from './doc'
import { purpose, response } from './rsvp'

export type Condition = { question: string; equals: string | boolean }
export type OptionRule = { option: string; showIf: Condition[] }

/** Read references against the already cleaned prefix, never against translated labels. */
export function readRules(raw: Record<string, unknown>, q: Question, earlier: Question[], issues: string[]) {
  function conditions(value: unknown): Condition[] {
    if (!Array.isArray(value) || value.length > earlier.length) {
      issues.push(`${q.id}: use at most one condition per earlier question`)
      return []
    }
    const result: Condition[] = []
    for (const condition of value) {
      const parent = earlier.find(item => item.id === condition?.question)
      const equals: unknown = condition?.equals
      if (!parent || result.some(item => item.question === parent.id)) {
        issues.push(`${q.id}: showIf must reference distinct earlier questions`)
      } else if ((parent.type === 'checkbox' && typeof equals === 'boolean') ||
                 (parent.type === 'select' && typeof equals === 'string' && parent.options?.includes(equals))) {
        result.push({ question: parent.id, equals })
      } else {
        issues.push(`${q.id}: use a stored option of ${parent.id} or a boolean for a checkbox`)
      }
    }
    return result
  }

  if (raw.showIf != null) {
    const rules = conditions(raw.showIf)
    if (rules.length) q.showIf = rules
  }
  if (raw.optionRules == null || (Array.isArray(raw.optionRules) && !raw.optionRules.length)) return
  if (!q.options || !Array.isArray(raw.optionRules) || raw.optionRules.length > q.options.length) {
    issues.push(`${q.id}: optionRules requires a select with matching options`)
    return
  }
  const rules: OptionRule[] = []
  for (const rule of raw.optionRules) {
    if (!q.options.includes(rule?.option) || rules.some(item => item.option === rule.option)) {
      issues.push(`${q.id}: each option rule must name a distinct existing option`)
      continue
    }
    const showIf = conditions(rule.showIf)
    if (!showIf.length) issues.push(`${q.id}: an option rule needs a condition`)
    else rules.push({ option: rule.option, showIf })
  }
  if (rules.length) q.optionRules = rules
}

/** One forward pass. Only visible, valid answers can unlock later fields.
 * Unchecked and hidden checkboxes differ even though neither is stored. */
export function resolveForm(questions: Question[], raw: Answers) {
  const values = new Map<string, string | boolean>()
  const options = new Map<string, string[]>()
  const automatic = new Set<string>()
  const visible = new Set<string>()
  const rejected = new Set<string>()
  const answers: Answers = {}
  const matches = (rules: Condition[]) => rules.every(rule => values.get(rule.question) === rule.equals)
  // Older RSVP forms can put a follow-up before its controller.
  const effective: Answers = {}
  for (const q of questions) {
    if (!q.showIf?.length && !q.optionRules?.length && Object.hasOwn(raw, q.id)) effective[q.id] = raw[q.id]!
  }
  for (const q of questions) {
    const legacy = response(questions, effective)
    const value = Object.hasOwn(raw, q.id) ? raw[q.id] : undefined
    delete effective[q.id]
    if (legacy.declined && purpose(q) !== 'attendance') continue
    if (q.showIf?.length ? !matches(q.showIf) : !legacy.visible(q)) continue
    if (q.type === 'select') {
      const allowed = (q.options ?? []).filter(option => {
        const rule = q.optionRules?.find(item => item.option === option)
        return !rule || matches(rule.showIf)
      })
      options.set(q.id, allowed)
      const selected = typeof value === 'string' && !q.options?.includes(value) ? value.trim() : value
      if (selected != null && selected !== '' && (typeof selected !== 'string' || !allowed.includes(selected))) rejected.add(q.id)
      if (!allowed.length) continue
      if (allowed.length === 1 && (q.optionRules?.length || q.showIf?.length)) {
        automatic.add(q.id)
        answers[q.id] = allowed[0]!
      } else if (typeof selected === 'string' && allowed.includes(selected)) answers[q.id] = selected
    } else if (q.type === 'checkbox') {
      values.set(q.id, value === true)
      if (value === true) answers[q.id] = true
    } else if (typeof value === 'string' && value.trim()) {
      answers[q.id] = value.trim().slice(0, q.type === 'longtext' ? 1000 : 300)
    }
    visible.add(q.id)
    if (Object.hasOwn(answers, q.id)) {
      effective[q.id] = answers[q.id]!
      values.set(q.id, answers[q.id]!)
    }
  }
  const missing = questions.filter(q => visible.has(q.id) && (q.required || purpose(q) === 'attendance') && !Object.hasOwn(answers, q.id))
  return { answers, options, automatic, visible, rejected, missing, reply: response(questions, answers) }
}
