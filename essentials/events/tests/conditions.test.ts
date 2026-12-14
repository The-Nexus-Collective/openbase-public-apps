import { expect, it } from 'vitest'
import { resolveForm } from '../shared/conditions'
import { cleanDoc, type Question } from '../shared/doc'
import { localizedPage, pageTexts } from '../shared/languages'
import { model } from './landing-model'
import { conditionalQuestions } from './conditional-form'

it('retains the original choices and both kinds of rules across saving and translation', () => {
  const questions = conditionalQuestions()
  const { doc, ruleIssues } = cleanDoc({ form: { questions } })
  expect(ruleIssues).toEqual([])
  expect(doc.form.questions).toEqual(questions)
  const page = model(doc)
  page.event.language = 'de'
  page.translations = pageTexts(page).map(source => ({ source, en: 'EN ' + source }))
  const translated = localizedPage(page, 'en').doc.form.questions
  expect(translated[0]).toMatchObject({ options: ['Ja', 'Nein'], optionLabels: ['EN Ja', 'EN Nein'] })
  const single = resolveForm(translated, { plus1: 'Nein', hotel: 'Ja', anreise: 'Nein', guest_name: 'stale', origin: 'stale', transport: 'Zug' })
  expect(single.answers).toEqual({ plus1: 'Nein', hotel: 'Ja', hotel_zimmer: '1 Person', anreise: 'Nein' })
  expect(single.missing).toEqual([])
  expect(resolveForm(questions, { plus1: 'Ja', hotel: 'Ja' }).options.get('hotel_zimmer')).toEqual(['1 Person', '2 Personen'])
  expect(resolveForm(questions, { plus1: 'Nein', hotel: 'Nein', hotel_zimmer: '2 Personen' }).rejected.size).toBe(0)
})

it('uses AND, clears chains and distinguishes unchecked from hidden checkboxes', () => {
  const questions: Question[] = [
    { id: 'a', type: 'checkbox', label: 'A' },
    { id: 'b', type: 'checkbox', label: 'B', showIf: [{ question: 'a', equals: true }] },
    { id: 'c', type: 'select', options: ['X', 'Y', 'Z'], label: 'C', showIf: [{ question: 'b', equals: false }],
      optionRules: [{ option: 'X', showIf: [{ question: 'a', equals: true }, { question: 'b', equals: true }] }] },
    { id: 'd', type: 'text', label: 'D', showIf: [{ question: 'c', equals: 'Y' }, { question: 'a', equals: true }] },
  ]
  expect(cleanDoc({ form: { questions } }).ruleIssues).toEqual([])
  const shown = resolveForm(questions, { a: true, c: 'Y', d: 'ok' })
  expect(shown.options.get('c')).toEqual(['Y', 'Z'])
  expect(shown.answers.d).toBe('ok')
  expect(resolveForm(questions, { ...shown.answers, a: false }).answers).toEqual({})
  expect(resolveForm(questions, { ...shown.answers, b: true }).answers).toEqual({ a: true, b: true })
  expect(resolveForm(questions, { ...shown.answers, c: 'X' }).answers).toEqual({ a: true })
})

it('rejects unknown, self, later, text and invalid option references', () => {
  for (const question of ['unknown', 'hotel_zimmer', 'anreise', 'guest_name', 'hotel']) {
    const questions = conditionalQuestions()
    questions[3]!.showIf = [{ question, equals: question === 'hotel' ? 'Yes' : 'Ja' }]
    expect(cleanDoc({ form: { questions } }).ruleIssues.length).toBeGreaterThan(0)
  }
  const questions = conditionalQuestions()
  questions[3]!.optionRules![0]!.option = '3 Personen'
  expect(cleanDoc({ form: { questions } }).ruleIssues.length).toBeGreaterThan(0)
})

it('leaves legacy one-option questions unanswered', () => {
  const result = resolveForm([{ id: 'plain', type: 'select', options: ['Only'], label: 'Choice', required: true }], {})
  expect(result.answers).toEqual({})
  expect(result.missing).toHaveLength(1)
})
