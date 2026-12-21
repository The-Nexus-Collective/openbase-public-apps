import { describe, expect, it } from 'vitest'
import { bookContractAnswer, slotsContractAnswer } from '../server/contract-answer'
import type { BookResult, SlotsResult } from '../shared/types'

describe('booking@1 answers', () => {
  it('flattens free start times into the contract slots list', () => {
    const result: SlotsResult = {
      timeZone: 'Europe/Berlin',
      days: [
        { date: '2026-12-21', slots: ['2026-12-21T09:00:00.000Z', '2026-12-21T09:30:00.000Z'] },
        { date: '2026-12-22', slots: [] },
        { date: '2026-12-23', slots: ['2026-12-23T10:00:00.000Z'] },
      ],
    }
    expect(slotsContractAnswer(result)).toEqual({
      slots: ['2026-12-21T09:00:00.000Z', '2026-12-21T09:30:00.000Z', '2026-12-23T10:00:00.000Z'],
    })
  })

  it('answers a booking with its id and manage link', async () => {
    const booked = {
      token: 'manage-token',
      booking: { id: '11111111-1111-4111-8111-111111111111' },
    } as BookResult
    const ctx = {
      db: {
        collection: () => ({
          list: async () => [{ scope: 'site', siteUrl: 'https://booking.example.test/' }],
        }),
      },
    }
    expect(await bookContractAnswer(ctx as never, booked)).toEqual({
      id: '11111111-1111-4111-8111-111111111111',
      manageUrl: 'https://booking.example.test/m/manage-token',
    })
  })

  it('omits the manage link when Booking has no public address yet', async () => {
    const booked = {
      token: 'manage-token',
      booking: { id: '11111111-1111-4111-8111-111111111111' },
    } as BookResult
    const ctx = {
      db: {
        collection: () => ({
          list: async () => [],
        }),
      },
    }
    expect(await bookContractAnswer(ctx as never, booked)).toEqual({
      id: '11111111-1111-4111-8111-111111111111',
    })
  })
})
