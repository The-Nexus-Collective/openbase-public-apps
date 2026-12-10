import { describe, expect, it } from 'vitest'
import { all, as, day, exitTemplate, hr, hrCore, people, settle, unique } from './helpers'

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

/** An exit in five days, with steps for the member due before it. */
async function memberSteps(names: string[]) {
  const core = await hrCore([{ exit: day(5) }])
  await exitTemplate({ legalEntity: core.de })
  await core.employments.raise('leaving', core.refs[0]!)
  await settle()
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  const steps = await Promise.all(names.map((name) => hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(name), items: [{ key: 'ok', type: 'checkbox', label: all('OK'), required: true }] })))
  const ids: string[] = []
  for (const [i, step] of steps.entries()) {
    ids.push((await hr.action<{ id: string }>('addRunStep', { run: run!.id, step: step.id, responsible: [{ role: 'named', ref: people.member.id }], deadline: { anchor: 'exit', offset: i - 4, unit: 'days' } })).id)
  }
  return { core, run: run!, ids }
}

describe('reminders (O14, OPEN-237)', () => {
  it('[S66] a person gets one reminder a day naming all their steps; a closed run takes its reminders back', async () => {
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
  })

  it('[S66] HR Core erasing the person takes their reminders back (OPEN-263)', async () => {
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

  it('[S67] only the current Monday digest is unread: the next week’s digest withdraws the one before, and a digest whose steps are all finished is withdrawn', async () => {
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
