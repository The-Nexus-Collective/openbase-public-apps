import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'
import { checkAnswers } from '../server/forms'
import type { FormQuestion } from '../openbase.app'

type Made = { id: string }
type FormState = { id: string; questions: FormQuestion[] }

const employee = as('employee')

const kind: FormQuestion = { property: 'k', name: 'Kind', type: 'select', options: [{ id: 'bug', label: 'Bug', color: null }, { id: 'idea', label: 'Idea', color: null }], required: true, description: '' }
const steps: FormQuestion = { property: 's', name: 'Steps', type: 'text', required: true, description: '', long: true, when: { property: 'k', value: 'bug' } }
const tags: FormQuestion = { property: 't', name: 'Tags', type: 'multi', options: [{ id: 'a', label: 'A', color: null }, { id: 'b', label: 'B', color: null }], required: false, description: '', max: 1 }

describe('more of what a form asks', () => {
  it('asks a question only after the answer it depends on, and drops answers to questions not shown', () => {
    expect(() => checkAnswers([kind, steps], { k: 'bug' })).toThrow()
    expect(checkAnswers([kind, steps], { k: 'idea', s: 'ignored' }).values).toEqual({ k: 'idea' })
    expect(checkAnswers([kind, steps], { k: 'bug', s: 'Click twice' }).values).toEqual({ k: 'bug', s: 'Click twice' })
  })

  it('refuses more options than a question allows', () => {
    expect(() => checkAnswers([tags], { t: ['a', 'b'] })).toThrow()
    expect(checkAnswers([tags], { t: ['a'] }).values).toEqual({ t: ['a'] })
  })

  it('asks for people, keeps how options show, and refuses a condition on a later question', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Requests' })).id
    const owner = (await employee.action<Made>('addProperty', { database: db, name: 'Owner', type: 'person' })).id
    const done = (await employee.action<Made>('addProperty', { database: db, name: 'Urgent', type: 'checkbox' })).id
    const view = await employee.action<Made>('createView', { database: db, name: 'Ask', type: 'form' })
    const form = (await employee.action<{ form: FormState }>('queryView', { database: db, view: view.id })).form
    const saved = await employee.action<FormState>('setForm', { form: form.id, questions: [{ property: 'title', required: true }, { property: done }, { property: owner, when: { property: done, value: 'true' } }] })
    expect(saved.questions.map((q) => [q.type, q.when?.property ?? null])).toEqual([['text', null], ['checkbox', null], ['person', done]])
    await expect(employee.action('setForm', { form: form.id, questions: [{ property: owner, when: { property: done, value: 'true' } }, { property: done }] })).rejects.toMatchObject({ status: 422 })
    const made = await employee.action<{ id: string }>('submitForm', { form: form.id, answers: { title: 'Help', [done]: true, [owner]: [people.colleague.id] } })
    expect((await employee.action<{ row: { values: Record<string, unknown> } }>('row', { page: made.id })).row.values[owner]).toEqual([people.colleague.id])
  })
})
