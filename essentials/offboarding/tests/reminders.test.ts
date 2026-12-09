import { describe, expect, it } from 'vitest'
import { all, as, day, exitTemplate, hr, hrCore, people, settle, unique } from './helpers'

type Note = { title: string; body: string | null; readAt: string | null }

// The member persona is named on no other test's steps, so their inbox holds only what these tests remind them of.
const notes = async () => (await as('member').notifications.list({ limit: 100 })).items as Note[]
const about = async (name: string) => (await notes()).filter((n) => n.title.includes(name) || (n.body ?? '').includes(name))
// A reminder taken back counts as read, or leaves the inbox once the member no longer reads its step.
const unread = async (name: string) => (await about(name)).filter((n) => !n.readAt)
const rowsOf = async (step: string) => (await hr.collection('reminders').list({ where: { person: people.member.id }, limit: 100 })).filter((r) => (r.steps as string[]).includes(step))

/** An exit in five days, with steps for the member due before it. */
async function memberSteps(names: string[]) {
  const core = await hrCore([{ exit: day(5) }])
  await exitTemplate({ legalEntity: core.de })
  await core.employments.raise('leaving', core.refs[0]!)
  await settle()
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  const ids: string[] = []
  for (const [i, name] of names.entries()) {
    const step = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(name), items: [{ key: 'ok', type: 'checkbox', label: all('OK'), required: true }] })).id
    ids.push((await hr.action<{ id: string }>('addRunStep', { run: run!.id, step, responsible: [{ role: 'named', ref: people.member.id }], deadline: { anchor: 'exit', offset: i - 4, unit: 'days' } })).id)
  }
  return { core, run: run!, ids }
}

describe('reminders (O14, OPEN-237)', () => {
  it('[S66] a person gets one reminder a day naming all their steps; a closed run takes its reminders back, and so does HR Core erasing the person (OPEN-263)', async () => {
    const keys = unique('Keys back')
    const laptop = unique('Laptop back')
    const first = await memberSteps([keys, laptop])
    await hr.triggers.fire('daily')
    await settle()
    const [one, ...more] = await about(keys)
    expect(more).toHaveLength(0)
    expect(one!.title).toMatch(/^Offboarding: 2 /)
    expect(one!.body).toContain(laptop)
    expect(await rowsOf(first.ids[0]!)).toHaveLength(1)
    // The night again on the same day names neither step a second time.
    await hr.triggers.fire('daily')
    await settle()
    expect(await about(keys)).toHaveLength(1)

    await hr.action('closeRun', { run: first.run.id, reason: 'Handed over in person' })
    await settle()
    expect(await unread(keys)).toEqual([])
    expect(await rowsOf(first.ids[0]!)).toEqual([])

    const badge = unique('Badge back')
    const second = await memberSteps([badge])
    await hr.triggers.fire('daily')
    await settle()
    expect(await unread(badge)).toHaveLength(1)
    await second.core.employees.raise('erased', second.core.leavers[0]!)
    await settle()
    expect(await hr.collection('runs').get(second.run.id)).toBeNull()
    expect(await unread(badge)).toEqual([])
    expect(await rowsOf(second.ids[0]!)).toEqual([])
  })
})
