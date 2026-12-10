import { describe, expect, it } from 'vitest'
import {
  busyIntervalsFromEvents,
  cellsForInterval,
  checkSlotAvailability,
  computeSlots,
  holdCellsForBooking,
  type SlotEngineConfig,
} from '../shared/slots'
import { addCalendarDays, instantOf, localDateOf, validZone, wallOf } from '../shared/tz'

const BERLIN = 'Europe/Berlin'

const baseConfig = (overrides: Partial<SlotEngineConfig> = {}): SlotEngineConfig => ({
  timeZone: BERLIN,
  hours: {
    0: [{ start: '01:00', end: '05:00' }, { start: '09:00', end: '12:00' }],
    1: [{ start: '09:00', end: '17:00' }],
    2: [{ start: '09:00', end: '17:00' }],
    3: [{ start: '09:00', end: '17:00' }],
    4: [{ start: '09:00', end: '17:00' }],
    5: [{ start: '09:00', end: '17:00' }],
  },
  duration: 30,
  step: 30,
  bufferBefore: 0,
  bufferAfter: 0,
  notice: 0,
  horizon: 365,
  ...overrides,
})

describe('time-zone helpers', () => {
  it('validates IANA zones and round-trips wall times across DST', () => {
    expect(validZone(BERLIN)).toBe(true)
    expect(validZone('America/New_York')).toBe(true)
    expect(validZone('Not/A_Zone')).toBe(false)

    // Winter time (CET = UTC+1)
    const winter = instantOf({ year: 2026, month: 1, day: 15, hour: 9, minute: 0, second: 0 }, BERLIN)
    expect(winter.toISOString()).toBe('2026-01-15T08:00:00.000Z')
    expect(wallOf(winter, BERLIN)).toMatchObject({ year: 2026, month: 1, day: 15, hour: 9, minute: 0 })

    // Summer time (CEST = UTC+2)
    const summer = instantOf({ year: 2026, month: 7, day: 15, hour: 9, minute: 0, second: 0 }, BERLIN)
    expect(summer.toISOString()).toBe('2026-07-15T07:00:00.000Z')
    expect(localDateOf(summer, BERLIN)).toBe('2026-07-15')
    expect(addCalendarDays('2026-02-28', 1)).toBe('2026-03-01')
  })
})

describe('slot engine', () => {
  it('[S3] generates DST-safe slots across spring-forward and fall-back transitions', () => {
    const now = new Date('2026-01-01T00:00:00.000Z')

    // Europe/Berlin spring forward: Sunday 2026-03-29 (02:00 jumps to 03:00).
    // Window 01:00-05:00 has 3 real hours: 01:00, 01:30 (CET), then 03:00, 03:30, 04:00, 04:30 (CEST).
    const spring = computeSlots({
      config: baseConfig({ hours: { 0: [{ start: '01:00', end: '05:00' }] }, duration: 30, step: 30 }),
      from: '2026-03-29',
      to: '2026-03-29',
      now,
      busyEvents: [],
      heldCells: [],
    })
    expect(spring).toHaveLength(1)
    expect(spring[0]!.slots).toEqual([
      '2026-03-29T00:00:00.000Z', // 01:00 CET
      '2026-03-29T00:30:00.000Z', // 01:30 CET
      '2026-03-29T01:00:00.000Z', // 03:00 CEST (02:00 skipped)
      '2026-03-29T01:30:00.000Z', // 03:30 CEST
      '2026-03-29T02:00:00.000Z', // 04:00 CEST
      '2026-03-29T02:30:00.000Z', // 04:30 CEST
    ])

    // Europe/Berlin fall back: Sunday 2026-10-25 (02:00-03:00 occurs twice).
    // 09:00 on Saturday 2026-10-24 is 07:00Z (CEST); 09:00 on Monday 2026-10-26 is 08:00Z (CET).
    const aroundFall = computeSlots({
      config: baseConfig({
        hours: {
          6: [{ start: '09:00', end: '10:00' }],
          0: [{ start: '01:00', end: '04:00' }],
          1: [{ start: '09:00', end: '10:00' }],
        },
        duration: 60,
        step: 60,
      }),
      from: '2026-10-24',
      to: '2026-10-26',
      now: new Date('2026-10-01T00:00:00.000Z'),
      busyEvents: [],
      heldCells: [],
    })
    expect(aroundFall[0]!.slots).toEqual(['2026-10-24T07:00:00.000Z']) // 09:00 CEST
    expect(aroundFall[1]!.slots).toEqual([
      '2026-10-24T23:00:00.000Z', // 01:00 CEST
      '2026-10-25T00:00:00.000Z', // 02:00 CEST
      '2026-10-25T01:00:00.000Z', // 02:00 CET
      '2026-10-25T02:00:00.000Z', // 03:00 CET
    ])
    expect(aroundFall[2]!.slots).toEqual(['2026-10-26T08:00:00.000Z']) // 09:00 CET
  })

  it('respects minimum notice, booking horizon, and step granularity', () => {
    // Monday 2026-11-02 in Europe/Berlin (CET = UTC+1)
    const now = new Date('2026-11-02T08:15:00.000Z') // 09:15 CET
    const days = computeSlots({
      config: baseConfig({
        hours: {
          1: [{ start: '09:00', end: '12:00' }],
          2: [{ start: '09:00', end: '12:00' }],
          3: [{ start: '09:00', end: '12:00' }],
        },
        duration: 30,
        step: 15,
        notice: 60, // earliest = 10:15 CET = 09:15Z
        horizon: 1, // latest = 2026-11-03T08:15:00.000Z = Tue 09:15 CET
      }),
      from: '2026-11-02',
      to: '2026-11-04',
      now,
      busyEvents: [],
      heldCells: [],
    })
    // Monday: 10:15, 10:30, 10:45, 11:00, 11:15, 11:30 CET
    expect(days[0]!.slots[0]).toBe('2026-11-02T09:15:00.000Z')
    expect(days[0]!.slots[days[0]!.slots.length - 1]).toBe('2026-11-02T10:30:00.000Z')
    // Tuesday: only 09:00 and 09:15 CET fit within 24h horizon
    expect(days[1]!.slots).toEqual(['2026-11-03T08:00:00.000Z', '2026-11-03T08:15:00.000Z'])
    // Wednesday: beyond horizon
    expect(days[2]!.slots).toEqual([])
  })

  it('blocks non-transparent all-day events and ignores transparent and cancelled events', () => {
    const busy = busyIntervalsFromEvents(
      [
        { uid: 'allday-busy', start: '2026-11-03', end: '2026-11-04', allDay: true, transparent: false },
        { uid: 'allday-free', start: '2026-11-04', end: '2026-11-05', allDay: true, transparent: true },
        { uid: 'cancelled', start: '2026-11-04T08:00:00Z', end: '2026-11-04T09:00:00Z', status: 'CANCELLED' },
        { uid: 'transparent', start: '2026-11-04T09:00:00Z', end: '2026-11-04T10:00:00Z', transparent: true },
        { uid: 'real-meeting', start: '2026-11-04T09:00:00Z', end: '2026-11-04T09:30:00Z', status: 'CONFIRMED' },
      ],
      BERLIN,
    )
    expect(busy).toHaveLength(2)

    const days = computeSlots({
      config: baseConfig({
        hours: {
          2: [{ start: '09:00', end: '11:00' }],
          3: [{ start: '09:00', end: '11:00' }],
        },
        duration: 30,
        step: 30,
      }),
      from: '2026-11-03',
      to: '2026-11-04',
      now: new Date('2026-11-01T00:00:00Z'),
      busyEvents: [
        { uid: 'allday-busy', start: '2026-11-03', end: '2026-11-04', allDay: true, transparent: false },
        { uid: 'allday-free', start: '2026-11-04', end: '2026-11-05', allDay: true, transparent: true },
        { uid: 'cancelled', start: '2026-11-04T08:00:00Z', end: '2026-11-04T09:00:00Z', status: 'CANCELLED' },
        { uid: 'transparent', start: '2026-11-04T09:00:00Z', end: '2026-11-04T10:00:00Z', transparent: true },
        { uid: 'real-meeting', start: '2026-11-04T09:00:00Z', end: '2026-11-04T09:30:00Z', status: 'CONFIRMED' },
      ],
      heldCells: [],
    })
    // Tuesday blocked completely by all-day non-transparent event
    expect(days[0]!.slots).toEqual([])
    // Wednesday: 09:00 (08:00Z), 09:30 (08:30Z), [10:00 (09:00Z) blocked], 10:30 (09:30Z)
    expect(days[1]!.slots).toEqual([
      '2026-11-04T08:00:00.000Z',
      '2026-11-04T08:30:00.000Z',
      '2026-11-04T09:30:00.000Z',
    ])
  })

  it('enforces buffers across two different event types on the same host', () => {
    // Host has Type A (30m, bufferAfter 15m) booked at 10:00-10:30 UTC -> holds [10:00, 10:45).
    const holdsFromTypeA = holdCellsForBooking('2026-11-05T10:00:00.000Z', 30, 0, 15)
    expect(holdsFromTypeA).toHaveLength(9) // 45 min / 5 min
    expect(holdsFromTypeA[0]).toBe('2026-11-05T10:00:00.000Z')
    expect(holdsFromTypeA[holdsFromTypeA.length - 1]).toBe('2026-11-05T10:40:00.000Z')

    const calendarEvents = [{ uid: 'app-1-a', start: '2026-11-05T10:00:00.000Z', end: '2026-11-05T10:30:00.000Z' }]
    const now = new Date('2026-11-01T00:00:00.000Z')

    // Type B: 30m, bufferBefore 15m, step 15m -> needs [start - 15m, start + 30m) free of both calendar & holds.
    // 10:30 UTC needs [10:15, 11:00) -> blocked; 10:45 UTC needs [10:30, 11:15) -> blocked by Type A's buffer hold!
    // Earliest after Type A is 11:00 UTC (needs [10:45, 11:30)).
    const typeB = baseConfig({
      timeZone: 'UTC',
      hours: { 4: [{ start: '09:00', end: '12:00' }] },
      duration: 30,
      step: 15,
      bufferBefore: 15,
      bufferAfter: 0,
    })
    const slotsB = computeSlots({ config: typeB, from: '2026-11-05', to: '2026-11-05', now, busyEvents: calendarEvents, heldCells: holdsFromTypeA })
    expect(slotsB[0]!.slots).toContain('2026-11-05T09:30:00.000Z')
    expect(slotsB[0]!.slots).not.toContain('2026-11-05T09:45:00.000Z')
    expect(slotsB[0]!.slots).not.toContain('2026-11-05T10:30:00.000Z')
    expect(slotsB[0]!.slots).not.toContain('2026-11-05T10:45:00.000Z')
    expect(slotsB[0]!.slots).toContain('2026-11-05T11:00:00.000Z')

    // Type C: 30m, bufferBefore 0m -> can start right after Type A's buffer ends at 10:45 UTC.
    const typeC = baseConfig({
      timeZone: 'UTC',
      hours: { 4: [{ start: '09:00', end: '12:00' }] },
      duration: 30,
      step: 15,
      bufferBefore: 0,
      bufferAfter: 0,
    })
    expect(checkSlotAvailability({ startIso: '2026-11-05T10:30:00.000Z', config: typeC, now, busyEvents: calendarEvents, heldCells: holdsFromTypeA })).toBe('taken')
    expect(checkSlotAvailability({ startIso: '2026-11-05T10:45:00.000Z', config: typeC, now, busyEvents: calendarEvents, heldCells: holdsFromTypeA })).toBe('available')
    // Exclude own UID when rescheduling:
    expect(checkSlotAvailability({ startIso: '2026-11-05T10:00:00.000Z', config: typeC, now, busyEvents: calendarEvents, heldCells: [], excludeUid: 'app-1-a' })).toBe('available')
  })

  it('rejects ranges longer than 45 days and aligns 5-minute hold cells cleanly', () => {
    expect(() =>
      computeSlots({
        config: baseConfig(),
        from: '2026-11-01',
        to: '2026-12-20',
        now: new Date('2026-10-01T00:00:00Z'),
        busyEvents: [],
        heldCells: [],
      }),
    ).toThrow(/45/)
    expect(cellsForInterval(Date.parse('2026-11-05T10:02:00Z'), Date.parse('2026-11-05T10:07:00Z'))).toEqual([
      '2026-11-05T10:00:00.000Z',
      '2026-11-05T10:05:00.000Z',
    ])
  })
})
