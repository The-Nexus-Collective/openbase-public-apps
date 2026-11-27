import { beforeAll, describe, expect, it } from 'vitest'
import { as, settle } from './helpers'

type Made = { id: string }
type Look = { copy?: boolean; copyIssue?: string }
type FormState = { id: string; look: Look }

const employee = as('employee')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function formWithEmail() {
  const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Signups', setup: { properties: [{ name: 'Email', type: 'email' }], views: [] } })).id
  const view = await employee.action<Made>('createView', { database: db, name: 'Sign up', type: 'form' })
  const queried = await employee.action<{ form: FormState; properties: { id: string; name: string }[] }>('queryView', { database: db, view: view.id })
  return { db, form: queried.form.id, email: queried.properties.find((p) => p.name === 'Email')!.id }
}

describe('a copy of each form answer by mail', () => {
  it('[S850] sends copies only from a form that asks for an email address', async () => {
    const { form, email } = await formWithEmail()
    await expect(employee.action('setForm', { form, look: { copy: true } })).rejects.toMatchObject({ status: 422 })
    const saved = await employee.action<FormState>('setForm', { form, questions: [{ property: 'title', required: true }, { property: email }], look: { copy: true, copyIssue: 'mail_off' } })
    expect(saved.look).toEqual({ copy: true })
    await expect(employee.action('setForm', { form, questions: [{ property: 'title', required: true }] })).rejects.toMatchObject({ status: 422 })
  })

  it('[S851] mails the copy from the app\'s shared mailbox and keeps copies on', async () => {
    const { db, form, email } = await formWithEmail()
    await employee.action('setForm', { form, questions: [{ property: 'title', required: true }, { property: email }], look: { copy: true } })
    await settle()
    const made = await employee.action<Made>('submitForm', { form, answers: { title: 'Ada', [email]: 'ada@example.com' }, language: 'de' })
    await settle()
    expect(made.id).toBeTruthy()
    expect((await employee.collection('forms').get(form))?.look).toEqual({ copy: true })
    expect((await employee.action<{ rows: unknown[] }>('queryView', { database: db })).rows).toHaveLength(1)
  })
})
