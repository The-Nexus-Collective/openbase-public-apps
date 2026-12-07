import { describe, expect, it } from 'vitest'
import type { Problem } from '../engine'
import { leaversAmong } from '../server/hr'
import type { Ctx } from '../server/model'
import { all, as, hr, people, unique } from './helpers'

const step = async (extra: Record<string, unknown> = {}) =>
  (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Laptop')), items: [{ key: 'ready', type: 'checkbox', label: all('Ready'), required: true }], ...extra })).id

const deadline = { anchor: 'exit', offset: -5, unit: 'workingDays' }

describe('the step library, groups and templates (§1)', () => {
  it('[S1] HR keeps a step, a group and a template; the template answers its setup check', async () => {
    const laptop = await step()
    const it = (await hr.action<{ id: string }>('saveGroup', { name: all('IT'), members: [people.colleague.id] })).id
    const saved = await hr.action<{ id: string; revision: number; problems: Problem[] }>('saveTemplate', {
      name: all(unique('Exit')),
      rules: [{ country: 'nl' }],
      steps: [{ key: 'laptop', step: laptop, responsible: [{ role: 'group', ref: it }], deadline }],
    })
    expect(saved).toMatchObject({ revision: 1, problems: [] })
    const [row] = await hr.collection('templates').list({ where: { id: saved.id }, limit: 1 })
    expect(row).toMatchObject({ rules: [{ country: 'NL' }], steps: [{ key: 'laptop', step: laptop, deadline }], reminders: { lead: 7, every: 7 }, archived: false })
    const again = await hr.action<{ revision: number }>('saveTemplate', { id: saved.id, name: all('Office'), steps: [] })
    expect(again.revision).toBe(2)
  })

  it('[S8] HR (offboarding) reads the library, the groups and the templates; a colleague given the role does too', async () => {
    const group = (await hr.action<{ id: string }>('saveGroup', { name: all(unique('Facilities')), members: [people.member.id] })).id
    await hr.assignRole('hr', people.colleague.id)
    try {
      const [row] = await as('colleague').collection('groups').list({ where: { id: group }, limit: 1 })
      expect(row).toMatchObject({ members: [people.member.id] })
      expect(await as('colleague').action('myAccess', {})).toEqual({ hr: true })
    } finally {
      await hr.revokeRole('hr', people.colleague.id)
    }
    expect(await as('colleague').collection('groups').list({ where: { id: group }, limit: 1 })).toEqual([])
  })

  it('[S2] people without HR (offboarding) change nothing and read no setup', async () => {
    await expect(as('employee').action('saveStep', { kind: 'general', name: all('x') })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('saveTemplate', { name: all('x'), steps: [] })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('saveGroup', { name: all('x') })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('setupCheck', {})).rejects.toMatchObject({ status: 403 })
    expect(await as('employee').collection('templates').list({ limit: 5 })).toEqual([])
    expect(await as('employee').collection('groups').list({ limit: 5 })).toEqual([])
    expect(await as('employee').action('myAccess', {})).toEqual({ hr: false })
    expect(await hr.action('myAccess', {})).toEqual({ hr: true })
  })

  it('[S3] a template naming steps that do not exist, a key twice or a wrong anchor is refused with every problem', async () => {
    const laptop = await step()
    await expect(
      hr.action('saveTemplate', {
        name: all('Broken'),
        steps: [
          { key: 'a', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } },
          { key: 'a', step: laptop, responsible: [{ role: 'boss' }], deadline },
        ],
      }),
    ).rejects.toMatchObject({ status: 400, issues: ['steps[0].deadline.anchor: one of exit, lastWorkingDay, notice', 'steps[1].key: a is used twice', expect.stringContaining('steps[1].responsible[0].role')] })
    await expect(hr.action('saveTemplate', { name: all('Broken'), steps: [{ key: 'a', step: 'nope', responsible: [{ role: 'hr' }], deadline }] })).rejects.toMatchObject({
      status: 400,
      issues: ['a: engine.step.missing'],
    })
  })

  it('[S4] the setup check names missing languages, steps without items, mails without recipients and empty groups', async () => {
    const empty = (await hr.action<{ id: string }>('saveGroup', { name: all('Empty') })).id
    const bare = await step({ items: [] })
    const mail = await step({ kind: 'mail', items: [], mail: { mode: 'onDue', subject: { en: 'Hi {{firstName}} {{salary}}' }, body: all('Welcome'), to: [] } })
    const saved = await hr.action<{ id: string; problems: Problem[] }>('saveTemplate', {
      name: { en: unique('Thin') },
      steps: [
        { key: 'bare', step: bare, responsible: [{ role: 'group', ref: empty }], deadline },
        { key: 'mail', step: mail, responsible: [], deadline },
      ],
    })
    const codes = saved.problems.map((p) => `${p.code}${p.locale ? `:${p.locale}` : ''}${p.step ? `@${p.step}` : ''}`)
    expect(codes).toEqual([
      'engine.template.name:de',
      'engine.template.name:pl',
      'engine.template.name:nb',
      'engine.group.empty@bare',
      'engine.step.noItems@bare',
      'engine.mail.noRecipients@mail',
      'engine.mail.subject:de@mail',
      'engine.mail.subject:pl@mail',
      'engine.mail.subject:nb@mail',
      'engine.mail.placeholder@mail',
    ])
    const check = await hr.action<{ problems: Problem[] }>('setupCheck', {})
    expect(check.problems.filter((p) => p.template === saved.id)).toHaveLength(codes.length)
  })

  it('[S5] a copy is picked by hand only and named "(copy)" in every language; an archived template is kept', async () => {
    const laptop = await step()
    const name = unique('Warehouse')
    const original = await hr.action<{ id: string }>('saveTemplate', { name: all(name), rules: [{ country: 'NL' }], steps: [{ key: 'laptop', step: laptop, responsible: [{ role: 'manager' }], deadline }] })
    const copy = await hr.action<{ id: string }>('copyTemplate', { id: original.id })
    const [row] = await hr.collection('templates').list({ where: { id: copy.id }, limit: 1 })
    expect(row).toMatchObject({ rules: [], version: 1, name: { en: `${name} (copy)`, de: `${name} (de) (Kopie)`, pl: `${name} (pl) (kopia)`, nb: `${name} (nb) (kopi)` } })
    await hr.action('archiveTemplate', { id: original.id, archived: true })
    const [archived] = await hr.collection('templates').list({ where: { id: original.id }, limit: 1 })
    expect(archived).toMatchObject({ archived: true })
  })

  it('[S6] a group named by a template cannot be deleted; an unused one can', async () => {
    const laptop = await step()
    const used = (await hr.action<{ id: string }>('saveGroup', { name: all('Office'), members: [people.member.id] })).id
    const spare = (await hr.action<{ id: string }>('saveGroup', { name: all('Spare') })).id
    await hr.action('saveTemplate', { name: all(unique('Uses group')), steps: [{ key: 'laptop', step: laptop, responsible: [{ role: 'group', ref: used }], deadline }] })
    await expect(hr.action('deleteGroup', { id: used })).rejects.toMatchObject({ status: 409 })
    expect(await hr.action('deleteGroup', { id: spare })).toEqual({ deleted: true })
  })

  it('[S7] an archived step stays in the library and templates using it show it; a step with a bad item is refused', async () => {
    const laptop = await step()
    const t = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('Archive')), steps: [{ key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline }] })
    await hr.action('archiveStep', { id: laptop, archived: true })
    const check = await hr.action<{ problems: Problem[] }>('setupCheck', {})
    expect(check.problems.filter((p) => p.template === t.id).map((p) => p.code)).toEqual(['engine.step.archived'])
    await hr.action('archiveStep', { id: laptop, archived: false })
    await expect(hr.action('saveStep', { kind: 'general', name: all('x'), items: [{ key: 'a b', type: 'checkbox', label: all('A') }] })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveStep', { kind: 'mail', name: all('x') })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('mail')] })
  })
})

describe('people who left, in groups', () => {
  it('[S53] a member counts as gone once every employee record HR Core holds of them is former or erased; without a record, or with one still employed, they stay; the setup check names no group while HR Core says nobody left', async () => {
    const records: Record<string, { state: string | null }[]> = { left: [{ state: 'former' }, { state: 'erased' }], moved: [{ state: 'former' }, { state: 'active' }], outside: [], joining: [{ state: 'joining' }] }
    const ctx = { formats: { list: async (_format: string, q: { where: { account: string } }) => ({ items: (records[q.where.account] ?? []).map((r, i) => ({ ref: `e${i}`, ...r })), next: null }) } } as unknown as Ctx
    expect([...(await leaversAmong(ctx, ['left', 'moved', 'outside', 'joining', 'left']))]).toEqual(['left'])
    const failing = { formats: { list: async () => { throw new Error('HR Core is away') } } } as unknown as Ctx
    expect([...(await leaversAmong(failing, ['left']))]).toEqual([])

    const group = (await hr.action<{ id: string }>('saveGroup', { name: all(unique('Facilities')), members: [people.member.id] })).id
    await hr.action('saveTemplate', { name: all(unique('Facilities')), steps: [{ key: 'desk', step: await step(), responsible: [{ role: 'group', ref: group }], deadline }] })
    const { problems } = await hr.action<{ problems: Problem[] }>('setupCheck', {})
    expect(problems.filter((p) => p.code === 'engine.group.left')).toEqual([])
  })
})
