import { describe, expect, it } from 'vitest'
import { all, as, day, hr, hrCore, people, settle, unique } from './helpers'

type Note = { title: string; body: string | null; readAt: string | null }

// The member persona is named on no other test's steps, so their inbox holds only what these tests remind them of.
const notes = async () => (await as('member').notifications.list({ limit: 100 })).items as Note[]
const about = async (name: string) => (await notes()).filter((n) => n.title.includes(name) || (n.body ?? '').includes(name))
// A reminder taken back counts as read, or leaves the inbox once the member no longer reads its step.
const unread = async (name: string) => (await about(name)).filter((n) => !n.readAt)
// The Monday digest's title in each language the member may read.
const DIGEST = /^(On|Off)boarding (this week|diese Woche|w tym tygodniu|denne uken)/
const DIGEST_ROW = /^digest:/
const unreadDigests = async () => (await notes()).filter((n) => DIGEST.test(n.title) && !n.readAt)
const rowsOf = async (step: string) => (await hr.collection('reminders').list({ where: { person: people.member.id }, limit: 100 })).filter((r) => (r.steps as string[]).includes(step))

/** A new hire starting in three days, with steps for the member due around the start. */
async function memberSteps(names: string[]) {
  const core = await hrCore([{ start: day(3) }])
  const save = (name: string) => hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(name), items: [{ key: 'ok', type: 'checkbox', label: all('OK'), required: true }] })
  const [laptop, ...steps] = await Promise.all([unique('Laptop'), ...names].map(save))
  const template = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('Office')), position: 0, rules: [{ legalEntity: core.de }], steps: [{ key: 'laptop', step: laptop!.id, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -3, unit: 'days' } }] })
  const run = { id: (await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: template.id })).run }
  const ids: string[] = []
  for (const [i, step] of steps.entries()) {
    ids.push((await hr.action<{ id: string }>('addRunStep', { run: run.id, step: step.id, responsible: [{ role: 'named', ref: people.member.id }], deadline: { anchor: 'start', offset: i - 1, unit: 'days' } })).id)
  }
  return { core, run, ids }
}

describe('reminders (O14, OPEN-237)', () => {
  it('[S94] a person gets one reminder a day naming all their steps, each step at most once a week; a reminder is taken back once its steps are done or skipped', async () => {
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
  })

  it('[S94] a reminder is taken back when its run ends', async () => {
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

  it('[S96] only the current Monday digest is unread: the next week’s digest withdraws the one before, and a digest whose steps are all finished is withdrawn', async () => {
    const first = unique('Contract copy')
    const week1 = await memberSteps([first])
    await hr.triggers.fire('digest')
    await settle()
    const [one, ...more] = await unreadDigests()
    expect(more).toHaveLength(0)
    expect(one!.body).toContain(first)

    // The next week the member has another step: a new digest lists both, and it alone is unread.
    const second = unique('Parking card')
    const week2 = await memberSteps([second])
    await hr.triggers.fire('digest')
    await settle()
    const [now, ...older] = await unreadDigests()
    expect(older).toHaveLength(0)
    expect(now!.body).toContain(first)
    expect(now!.body).toContain(second)
    expect((await hr.collection('reminders').list({ where: { person: people.member.id }, limit: 100 })).filter((r) => DIGEST_ROW.test(r.key))).toHaveLength(1)

    // Its steps finished, nothing in it needs the member any more.
    await hr.action('skipStep', { step: week1.ids[0]!, reason: 'Not needed' })
    await hr.action('skipStep', { step: week2.ids[0]!, reason: 'Not needed' })
    await settle()
    expect(await unreadDigests()).toEqual([])
  })
})
