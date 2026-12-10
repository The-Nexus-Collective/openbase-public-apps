import { describe, expect, it } from 'vitest'
import {
  canClaimReport,
  canClaimWriter,
  canWrite,
  checkCooldown,
  checkRateLimit,
  COOLDOWN_LINES,
  COOLDOWN_MS,
  isLeaseActive,
  isReportLeaseActive,
  isTickClaimed,
  LEASE_MS,
  MAX_TICKS_PER_MINUTE,
  nextLeaseUntil,
  nextReportLeaseUntil,
  nextTickUntil,
  pruneTickWindow,
  RATE_WINDOW_MS,
  REPORT_LEASE_MS,
  TICK_CLAIM_MS,
} from '../server/lease'
import { isCustomerSide, speakerRoleOf } from '../server/modes/sales'
import {
  boundTranscriptLines,
  callLanguageFromLocale,
  mapPassageSide,
  parseCoachLinesInput,
  parseMustAskInput,
  parseTeamsInput,
  passagesToTranscriptLines,
  type OccurrencePassage,
} from '../server/schemas'

describe('writer lease, tick claim and report lease', () => {
  const t0 = Date.parse('2026-12-10T10:00:00.000Z')

  it('tracks active vs expired writer leases strictly', () => {
    const until = nextLeaseUntil(t0)
    expect(Date.parse(until)).toBe(t0 + LEASE_MS)

    const lease = { writer: 'w1', writerUntil: until }
    expect(isLeaseActive(lease, t0 + LEASE_MS - 1)).toBe(true)
    expect(canWrite(lease, 'w1', t0 + LEASE_MS - 1)).toBe(true)
    expect(canWrite(lease, 'w2', t0 + LEASE_MS - 1)).toBe(false)
    expect(canClaimWriter(lease, t0 + LEASE_MS - 1)).toBe(false)

    // At and after expiry, old writer cannot write and a new window can claim.
    expect(isLeaseActive(lease, t0 + LEASE_MS)).toBe(false)
    expect(canWrite(lease, 'w1', t0 + LEASE_MS)).toBe(false)
    expect(canClaimWriter(lease, t0 + LEASE_MS)).toBe(true)
  })

  it('tracks tick claim expiry', () => {
    const until = nextTickUntil(t0)
    expect(Date.parse(until)).toBe(t0 + TICK_CLAIM_MS)
    expect(isTickClaimed({ tickClaim: 'c1', tickUntil: until }, t0 + 1_000)).toBe(true)
    expect(isTickClaimed({ tickClaim: 'c1', tickUntil: until }, t0 + TICK_CLAIM_MS)).toBe(false)
    expect(isTickClaimed({ tickClaim: null, tickUntil: until }, t0 + 1_000)).toBe(false)
  })

  it('tracks 5-minute report lease expiry for crash takeover', () => {
    const until = nextReportLeaseUntil(t0)
    expect(REPORT_LEASE_MS).toBe(5 * 60_000)
    expect(Date.parse(until)).toBe(t0 + REPORT_LEASE_MS)

    const lease = { reportClaim: 'r1', reportUntil: until }
    expect(isReportLeaseActive(lease, t0 + REPORT_LEASE_MS - 1)).toBe(true)
    expect(canClaimReport(lease, t0 + REPORT_LEASE_MS - 1)).toBe(false)

    expect(isReportLeaseActive(lease, t0 + REPORT_LEASE_MS)).toBe(false)
    expect(canClaimReport(lease, t0 + REPORT_LEASE_MS)).toBe(true)
    expect(canClaimReport({ reportClaim: null, reportUntil: until }, t0 + 1_000)).toBe(true)
  })
})

describe('rate guard and cool-down', () => {
  const t0 = Date.parse('2026-12-10T10:00:00.000Z')

  it('enforces max 6 ticks per sliding minute', () => {
    let ticks: number[] = []
    for (let i = 0; i < MAX_TICKS_PER_MINUTE; i++) {
      const res = checkRateLimit(ticks, t0 + i * 5_000)
      expect(res.allowed).toBe(true)
      ticks = res.nextTicks
    }
    expect(ticks).toHaveLength(MAX_TICKS_PER_MINUTE)

    const blocked = checkRateLimit(ticks, t0 + 35_000)
    expect(blocked.allowed).toBe(false)
    expect(blocked.nextTicks).toHaveLength(MAX_TICKS_PER_MINUTE)

    const recovered = checkRateLimit(ticks, t0 + RATE_WINDOW_MS + 1)
    expect(recovered.allowed).toBe(true)
    expect(pruneTickWindow(ticks, t0 + RATE_WINDOW_MS + 1)).toHaveLength(MAX_TICKS_PER_MINUTE - 1)
  })

  it('enforces 45s AND 4 lines cool-down for automatic ticks, skipped by manual', () => {
    const lastCardAt = new Date(t0).toISOString()

    expect(checkCooldown({ manual: false, lastCardAt: null, lastCardSeq: null, currentSeq: 1, nowMs: t0 })).toBe(true)
    expect(
      checkCooldown({ manual: false, lastCardAt, lastCardSeq: 5, currentSeq: 5 + COOLDOWN_LINES, nowMs: t0 + COOLDOWN_MS - 1 }),
    ).toBe(false)
    expect(
      checkCooldown({ manual: false, lastCardAt, lastCardSeq: 5, currentSeq: 5 + COOLDOWN_LINES - 1, nowMs: t0 + COOLDOWN_MS }),
    ).toBe(false)
    expect(
      checkCooldown({ manual: false, lastCardAt, lastCardSeq: 5, currentSeq: 5 + COOLDOWN_LINES, nowMs: t0 + COOLDOWN_MS }),
    ).toBe(true)
    expect(
      checkCooldown({ manual: true, lastCardAt, lastCardSeq: 5, currentSeq: 5, nowMs: t0 + 1_000 }),
    ).toBe(true)
  })
})

describe('sales mode roles and input validators', () => {
  it('treats team as colleague normally and as customer in roleplay', () => {
    expect(speakerRoleOf('self', false)).toBe('seller')
    expect(speakerRoleOf('other', false)).toBe('customer')
    expect(speakerRoleOf('team', false)).toBe('colleague')
    expect(isCustomerSide('team', false)).toBe(false)

    expect(speakerRoleOf('team', true)).toBe('customer')
    expect(isCustomerSide('team', true)).toBe(true)
    expect(isCustomerSide('other', true)).toBe(true)
  })

  it('validates line batches, trims long text, and rejects >50 items', () => {
    const ok = parseCoachLinesInput([
      { side: 'other', name: '  Anna  ', text: 'x'.repeat(1_200), at: '2026-12-10T10:00:00Z' },
    ])
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.data[0]?.name).toBe('Anna')
      expect(ok.data[0]?.text.length).toBe(1_000)
    }

    const tooMany = Array.from({ length: 51 }, (_, i) => ({
      side: 'other',
      name: 'Anna',
      text: `line ${i}`,
      at: '2026-12-10T10:00:00Z',
    }))
    expect(parseCoachLinesInput(tooMany).ok).toBe(false)
    expect(parseCoachLinesInput([{ side: 'boss', name: 'A', text: 'hi', at: '2026-12-10T10:00:00Z' }]).ok).toBe(false)
    expect(parseMustAskInput(['  Q1  ', '', 'Q2'])).toEqual({ ok: true, data: ['Q1', 'Q2'] })
    expect(parseTeamsInput(['t1', 't1', 't2'])).toEqual({ ok: true, data: ['t1', 't2'] })
    expect(callLanguageFromLocale('de')).toBe('de-DE')
    expect(callLanguageFromLocale('pl')).toBe('pl-PL')
    expect(callLanguageFromLocale('nb')).toBe('nb-NO')
    expect(callLanguageFromLocale(undefined)).toBe('en-GB')
  })
})

describe('occurrence passage side mapping and bounding', () => {
  const me = 'person-self-1'

  it('maps guest/phone to other, coached person to self, other members to team, and ignores media', () => {
    expect(mapPassageSide({ identity: 'g1', kind: 'guest', id: null, name: 'Alex' }, me)).toBe('other')
    expect(mapPassageSide({ identity: 'p1', kind: 'phone', id: null, name: 'Caller 42' }, me)).toBe('other')
    expect(mapPassageSide({ identity: 'm1', kind: 'member', id: me, name: 'Sam' }, me)).toBe('self')
    expect(mapPassageSide({ identity: 'm2', kind: 'member', id: 'person-colleague-2', name: 'Pat' }, me)).toBe('team')
    expect(mapPassageSide({ identity: 'm3', kind: 'member', id: null, name: 'Unlinked Member' }, me)).toBe('team')
    expect(mapPassageSide({ identity: 'scr1', kind: 'media', id: null, name: 'Screen' }, me)).toBeNull()
  })

  it('converts passages to sequentially numbered lines preserving capture-relative seconds and skipping media/empty', () => {
    const passages: OccurrencePassage[] = [
      { start: 2.5, end: 6.0, speaker: { identity: 'm1', kind: 'member', id: me, name: 'Sam' }, source: 'microphone', text: 'Welcome to the call.' },
      { start: 7.0, end: 11.0, speaker: { identity: 'scr1', kind: 'media', id: null, name: 'Demo video' }, source: 'screen_share_audio', text: 'Background product jingle.' },
      { start: 12.0, end: 18.0, speaker: { identity: 'g1', kind: 'guest', id: null, name: 'Alex' }, source: 'microphone', text: 'We spend five hours weekly on exports.' },
      { start: 19.0, end: 20.0, speaker: { identity: 'p1', kind: 'phone', id: null, name: 'Caller 88' }, source: 'microphone', text: '   ' },
      { start: 21.0, end: 25.0, speaker: { identity: 'p1', kind: 'phone', id: null, name: 'Caller 88' }, source: 'microphone', text: 'Budget sign-off is with Finance.' },
      { start: 26.0, end: 30.0, speaker: { identity: 'm2', kind: 'member', id: 'colleague-1', name: 'Pat' }, source: 'microphone', text: 'I can share the onboarding timeline.' },
    ]

    expect(passagesToTranscriptLines(passages, me)).toEqual([
      { seq: 1, side: 'self', name: 'Sam', text: 'Welcome to the call.', startSec: 2.5 },
      { seq: 2, side: 'other', name: 'Alex', text: 'We spend five hours weekly on exports.', startSec: 12.0 },
      { seq: 3, side: 'other', name: 'Caller 88', text: 'Budget sign-off is with Finance.', startSec: 21.0 },
      { seq: 4, side: 'team', name: 'Pat', text: 'I can share the onboarding timeline.', startSec: 26.0 },
    ])
  })

  it('bounds long transcripts to the newest lines fitting within maxChars', () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({
      seq: i + 1,
      side: 'other' as const,
      name: 'Customer',
      text: `Segment ${i + 1}: ${'a'.repeat(80)}`,
    }))
    const bounded = boundTranscriptLines(lines, 500)
    expect(bounded.length).toBeGreaterThan(0)
    expect(bounded.length).toBeLessThan(20)
    expect(bounded[bounded.length - 1]?.seq).toBe(20)
  })
})
