import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, officeTemplate, people, settle, unique } from './helpers'

type Note = { title: string; body: string | null; readAt: string | null }

// The member persona is named on no other test's steps, so their inbox holds only what these tests remind them of.
const notes = async () => (await as('member').notifications.list({ limit: 100 })).items as Note[]
const about = async (name: string) => (await notes()).filter((n) => n.title.includes(name) || (n.body ?? '').includes(name))
// A reminder taken back counts as read, or leaves the inbox once the member no longer reads its step.
const unread = async (name: string) => (await about(name)).filter((n) => !n.readAt)
const rowsOf = async (step: string) => (await hr.collection('reminders').list({ where: { person: people.member.id }, limit: 100 })).filter((r) => (r.steps as string[]).includes(step))

/** A new hire starting in three days, with steps for the member due around the start. */
async function memberSteps(names: string[]) {
  const core = await hrCore([{ start: day(3) }])
  await officeTemplate({ legalEntity: core.de })
  await core.employments.raise('hired', core.refs[0]!)
  await settle()
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  const ids: string[] = []
  for (const [i, name] of names.entries()) {
    const step = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(name), items: [{ key: 'ok', type: 'checkbox', label: all('OK'), required: true }] })).id
    ids.push((await hr.action<{ id: string }>('addRunStep', { run: run!.id, step, responsible: [{ role: 'named', ref: people.member.id }], deadline: { anchor: 'start', offset: i - 1, unit: 'days' } })).id)
  }
  return { core, run: run!, ids }
}

describe('reminders (O14, OPEN-237)', () => {
  it('[S94] a person gets one reminder a day naming all their steps, each step at most once a week; a reminder is taken back once its steps are done or skipped, or the run ends', async () => {
    const desk = unique('Desk')
    const badge = unique('Badge')
    const { ids } = await memberSteps([desk, badge])
    const [deskStep, badgeStep] = ids as [string, string]
    await hr.triggers.fire('daily')
    await settle()
    const [one, ...more] = await about(desk)
    expect(more).toHaveLength(0)
    expect(one!.title).toMatch(/^Onboarding: 2 /)
    expect(one!.body).toContain(badge)
    expect(one!.readAt).toBeNull()
    expect(await rowsOf(deskStep)).toEqual([expect.objectContaining({ steps: expect.arrayContaining([deskStep, badgeStep]) })])

    // The night again on the same day names neither step a second time.
    await hr.triggers.fire('daily')
    await settle()
    expect(await about(desk)).toHaveLength(1)

    // One step done: the other still needs the member, so the reminder stays.
    await as('member').action('completeStep', { step: deskStep, answers: { ok: true } })
    await settle()
    expect((await about(desk))[0]!.readAt).toBeNull()
    // The other skipped: the reminder no longer matters and is taken back.
    await hr.action('skipStep', { step: badgeStep, reason: 'Not needed' })
    await settle()
    expect(await unread(desk)).toEqual([])
    expect(await rowsOf(deskStep)).toEqual([])

    // A run that ends takes its reminders back.
    const keys = unique('Keys')
    const second = await memberSteps([keys])
    await hr.triggers.fire('daily')
    await settle()
    expect(await about(keys)).toEqual([expect.objectContaining({ readAt: null })])
    await second.core.employments.raise('left', second.core.refs[0]!)
    await settle()
    expect(await hr.collection('runs').get(second.run.id)).toMatchObject({ state: 'cancelled' })
    expect(await unread(keys)).toEqual([])
    expect(await rowsOf(second.ids[0]!)).toEqual([])
  })
})
