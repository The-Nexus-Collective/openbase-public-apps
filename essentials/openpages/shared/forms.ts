import type { FormQuestion } from '../openbase.app'

export function shownQuestions(questions: FormQuestion[], answers: Record<string, unknown>): FormQuestion[] {
  const shown: FormQuestion[] = []
  for (const q of questions) {
    if (q.when) {
      const source = shown.find((s) => s.property === q.when!.property)
      const a = answers[q.when.property]
      const met = !!source && (Array.isArray(a) ? a.includes(q.when.value) : a === q.when.value || (q.when.value === 'true' && a === true) || (q.when.value === 'false' && (a === false || a === undefined)))
      if (!met) continue
    }
    shown.push(q)
  }
  return shown
}
