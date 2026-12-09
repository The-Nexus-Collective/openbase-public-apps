import { describe, expect, it } from 'vitest'
import type { Ctx, Request } from '../server/model'
import { sendReminders } from '../server/schedule'

type Sent = { to: string[]; key: string; title: string; read: boolean }

/** The notifications and requests a reminder run touches, as the platform keeps them. */
function inbox() {
  const sent: Sent[] = []
  const requests = new Map<string, Request>()
  const ctx = {
    notify: async (n: { to: string[]; key: string; title: string }) => {
      for (const p of n.to) if (!sent.some((s) => s.key === n.key && s.to[0] === p)) sent.push({ to: [p], key: n.key, title: n.title, read: false })
      return { results: [] }
    },
    notifications: {
      withdraw: async ({ key, to }: { key: string; to?: string[] }) => {
        let withdrawn = 0
        for (const s of sent) if (s.key === key && (!to || to.includes(s.to[0]!)) && !s.read) {
          s.read = true
          withdrawn++
        }
        return { withdrawn }
      },
    },
    db: {
      collection: () => ({
        update: async (id: string, patch: Partial<Request>) => {
          const next = { ...requests.get(id)!, ...patch }
          requests.set(id, next)
          return next
        },
      }),
    },
  } as unknown as Ctx
  const request = (id: string) => {
    const req = { id, title: `Leave ${id}`, titles: null, period: null, reminders: null } as unknown as Request
    requests.set(id, req)
    return req
  }
  const unread = (person: string) => sent.filter((s) => s.to[0] === person && !s.read)
  return { ctx, sent, requests, request, unread }
}

describe('a weekly reminder replaces the one before (OPEN-237, round 7)', () => {
  it('[S19] over three weeks an approver has one unread reminder of an undecided request, not three', async () => {
    const box = inbox()
    box.request('r1')
    for (const [week, elapsed] of [[1, 2], [2, 7], [3, 12]] as const) {
      await sendReminders(box.ctx, [{ req: box.requests.get('r1')!, people: ['a', 'b'], key: `remind:r1:1:${elapsed}`, day: `2027-01-0${week}` }])
      for (const person of ['a', 'b']) expect(box.unread(person).map((s) => s.key), `week ${week}`).toEqual([`remind:r1:1:${elapsed}`])
    }
    expect(box.sent.filter((s) => s.to[0] === 'a')).toHaveLength(3)
  })

  it('[S19] a day’s bundle replaces the reminders of the requests in it, and the next week’s reminder replaces the bundle', async () => {
    const box = inbox()
    box.request('r1')
    box.request('r2')
    await sendReminders(box.ctx, [{ req: box.requests.get('r1')!, people: ['a'], key: 'remind:r1:1:2', day: '2027-01-04' }])
    await sendReminders(box.ctx, [
      { req: box.requests.get('r1')!, people: ['a'], key: 'remind:r1:1:7', day: '2027-01-11' },
      { req: box.requests.get('r2')!, people: ['a'], key: 'remind:r2:1:2', day: '2027-01-11' },
    ])
    expect(box.unread('a').map((s) => s.key)).toEqual(['remind-day:2027-01-11'])
    await sendReminders(box.ctx, [
      { req: box.requests.get('r1')!, people: ['a'], key: 'remind:r1:1:12', day: '2027-01-18' },
      { req: box.requests.get('r2')!, people: ['a'], key: 'remind:r2:1:7', day: '2027-01-18' },
    ])
    expect(box.unread('a').map((s) => s.key)).toEqual(['remind-day:2027-01-18'])
  })
})
