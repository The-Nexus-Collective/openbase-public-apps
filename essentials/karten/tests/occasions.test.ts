import { describe, expect, it } from 'vitest'
import { as, client, createCard, day, people, settle } from './helpers'

type Upcoming = { items: { id: string; title: string; on: string; inDays: number; years: number | null; recipient: { id: string; name: string | null } | null; cards: { id: string }[] }[] }

describe('occasions and reminders', () => {
  it('[S18] plans the reminder some days before the next date of a yearly occasion', async () => {
    const occasion = await client.collection('occasions').insert({ title: 'Birthday Ben', kind: 'birthday', date: day(30, 40), yearly: true, remindDays: 7 })
    await settle()
    const planned = await client.collection('occasions').get(occasion.id)
    expect(planned!.nextReminder).toBeTruthy()
    const at = new Date(planned!.nextReminder!)
    expect(at.toISOString().slice(0, 10)).toBe(day(23))
    expect(at.getUTCHours()).toBe(7)

    await client.collection('occasions').update(occasion.id, { remindDays: 14 })
    await settle()
    expect(new Date((await client.collection('occasions').get(occasion.id))!.nextReminder!).toISOString().slice(0, 10)).toBe(day(16))
  })

  it('[S19] reminds the owner when the date is near, then plans next year', async () => {
    const ben = await client.collection('recipients').insert({ name: 'Ben' })
    const occasion = await client.collection('occasions').insert({ title: 'Birthday Ben soon', kind: 'birthday', date: day(3, 30), yearly: true, remindDays: 7, recipient: ben.id })
    await settle()
    await client.triggers.fire('remind', `remind:${occasion.id}`)
    await settle()
    const notes = await client.notifications.list({ limit: 50 })
    expect(notes.items.some((n) => n.title === 'Birthday Ben soon')).toBe(true)
    const after = await client.collection('occasions').get(occasion.id)
    const following = new Date(day(3))
    following.setUTCFullYear(following.getUTCFullYear() + 1)
    expect(new Date(after!.nextReminder!).toISOString().slice(0, 10)).toBe(new Date(following.getTime() - 7 * 86_400_000).toISOString().slice(0, 10))
  })

  it('[S20] drops the reminder of a one-off occasion once its date has passed', async () => {
    const occasion = await client.collection('occasions').insert({ title: 'Housewarming', kind: 'other', date: day(20), remindDays: 5 })
    await settle()
    expect((await client.collection('occasions').get(occasion.id))!.nextReminder).toBeTruthy()
    await client.collection('occasions').update(occasion.id, { date: day(-2) })
    await settle()
    expect((await client.collection('occasions').get(occasion.id))!.nextReminder ?? null).toBeNull()
  })

  it('[S21] lists the coming occasions soonest first with their person and cards, only to their owner', async () => {
    const lea = await client.collection('recipients').insert({ name: 'Lea' })
    const later = await client.collection('occasions').insert({ title: 'Wedding day', kind: 'anniversary', date: day(40, 10), yearly: true, recipient: lea.id })
    const sooner = await client.collection('occasions').insert({ title: 'Lea turns', kind: 'birthday', date: day(10, 29), yearly: true, recipient: lea.id })
    await settle()
    const card = await createCard({ occasion: sooner.id })
    expect(card).toMatchObject({ recipient: lea.id, occasion: sooner.id, title: 'Lea turns' })

    const { items } = await client.action<Upcoming>('upcomingOccasions', { days: 60 })
    const mine = items.filter((i) => i.id === sooner.id || i.id === later.id)
    expect(mine.map((i) => i.id)).toEqual([sooner.id, later.id])
    expect(mine[0]).toMatchObject({ inDays: 10, years: 29, recipient: { id: lea.id, name: 'Lea' }, cards: [{ id: card.id, title: 'Lea turns' }] })
    expect(mine[1]).toMatchObject({ years: 10 })

    const colleague = as('colleague')
    const theirs = await colleague.action<Upcoming>('upcomingOccasions', {})
    expect(theirs.items.some((i) => i.id === sooner.id)).toBe(false)
    expect(await colleague.collection('occasions').get(sooner.id).catch(() => null)).toBeNull()
    expect(people.colleague.id).not.toBe(people.admin.id)
  })
})
