import { describe, expect, it } from 'vitest'
import {
  clampVetoMinutes,
  consentFallbackChannel,
  DAY_MS,
  deriveEffectivePolicy,
  evaluateColdEmailMarketBasis,
  evaluateRehabEntry,
  evaluateRehabRecovery,
  isColdEmailBlockedByMarket,
  isStrictIsoDateTime,
  isWithinContactCapWindow,
  normalizeBlocklistValue,
  shouldApproveOnVetoTimer,
  validateDossierFactList,
} from '../server/rules'

describe('W4 pure pipeline rules', () => {
  it('enforces exact rehab entry thresholds (19 vs 20 sends, 2.9% vs 3.0% bounce, 1.9% vs 2.0% unsubscribe)', () => {
    // 19 sends never enters rehab even with high bounce/unsub rates
    expect(evaluateRehabEntry({ sends: 19, bounces: 5, unsubscribes: 5 }).shouldEnter).toBe(false)
    // 20 sends with 0 bounces/unsubs stays healthy
    expect(evaluateRehabEntry({ sends: 20, bounces: 0, unsubscribes: 0 }).shouldEnter).toBe(false)
    // Exact bounce boundary: 2.9% (29/1000) stays healthy; 3.0% (30/1000 and 3/100) enters rehab
    expect(evaluateRehabEntry({ sends: 1000, bounces: 29, unsubscribes: 0 }).shouldEnter).toBe(false)
    const bounce30 = evaluateRehabEntry({ sends: 1000, bounces: 30, unsubscribes: 0 })
    expect(bounce30.shouldEnter).toBe(true)
    expect(bounce30.bounceAnomaly).toBe(true)
    expect(bounce30.reason).toMatch(/3\.0%/)
    expect(evaluateRehabEntry({ sends: 100, bounces: 3, unsubscribes: 0 }).shouldEnter).toBe(true)

    // Exact unsubscribe boundary: 1.9% (19/1000) stays healthy; 2.0% (20/1000 and 2/100 and 1/50) enters rehab
    expect(evaluateRehabEntry({ sends: 1000, bounces: 0, unsubscribes: 19 }).shouldEnter).toBe(false)
    const unsub20 = evaluateRehabEntry({ sends: 1000, bounces: 0, unsubscribes: 20 })
    expect(unsub20.shouldEnter).toBe(true)
    expect(unsub20.unsubAnomaly).toBe(true)
    expect(unsub20.reason).toMatch(/2\.0%/)
    expect(evaluateRehabEntry({ sends: 100, bounces: 0, unsubscribes: 2 }).shouldEnter).toBe(true)
    expect(evaluateRehabEntry({ sends: 50, bounces: 0, unsubscribes: 1 }).shouldEnter).toBe(true)
  })

  it('enforces exact rehab recovery threshold at 30 clean sends', () => {
    expect(evaluateRehabRecovery({ sends: 29, bounces: 0, unsubscribes: 0 }).recovered).toBe(false)
    expect(evaluateRehabRecovery({ sends: 30, bounces: 0, unsubscribes: 0 }).recovered).toBe(true)
    expect(evaluateRehabRecovery({ sends: 100, bounces: 2, unsubscribes: 1 }).recovered).toBe(true)
    expect(evaluateRehabRecovery({ sends: 100, bounces: 3, unsubscribes: 0 }).recovered).toBe(false)
    expect(evaluateRehabRecovery({ sends: 100, bounces: 0, unsubscribes: 2 }).recovered).toBe(false)
  })

  it('validates configurable veto window (15 min to 4 h)', () => {
    expect(clampVetoMinutes(undefined)).toBe(15)
    expect(clampVetoMinutes(15)).toBe(15)
    expect(clampVetoMinutes(240)).toBe(240)
    expect(() => clampVetoMinutes(14)).toThrow(/15 and 240/)
    expect(() => clampVetoMinutes(241)).toThrow(/15 and 240/)
  })

  it('applies consent rules per market basis, fails closed when market basis is missing/unreadable, and selects linkedin vs call fallback channel', () => {
    expect(evaluateColdEmailMarketBasis('opt_out', 'email', 'opt_out')).toBe('allowed')
    expect(evaluateColdEmailMarketBasis('legitimate_interest', 'email', 'legitimate_interest')).toBe('allowed')
    expect(evaluateColdEmailMarketBasis('consent_required', 'email', 'legitimate_interest')).toBe('consent_required')
    expect(evaluateColdEmailMarketBasis('consent_required', 'email', 'opt_out')).toBe('consent_required')
    // Fail closed when market is missing, unreadable (null), or unknown basis
    expect(evaluateColdEmailMarketBasis(null, 'email', 'opt_out')).toBe('market_unavailable')
    expect(evaluateColdEmailMarketBasis(undefined, 'email', 'legitimate_interest')).toBe('market_unavailable')
    expect(evaluateColdEmailMarketBasis('', 'email', 'opt_out')).toBe('market_unavailable')
    // Consented leads and non-email channels are unaffected
    expect(evaluateColdEmailMarketBasis('consent_required', 'email', 'consent')).toBe('allowed')
    expect(evaluateColdEmailMarketBasis(null, 'email', 'inbound')).toBe('allowed')
    expect(evaluateColdEmailMarketBasis(null, 'email', 'customer')).toBe('allowed')
    expect(evaluateColdEmailMarketBasis(null, 'call', 'legitimate_interest')).toBe('allowed')
    expect(evaluateColdEmailMarketBasis(null, 'linkedin', 'legitimate_interest')).toBe('allowed')

    expect(isColdEmailBlockedByMarket('opt_out', 'email', 'opt_out')).toBe(false)
    expect(isColdEmailBlockedByMarket('legitimate_interest', 'email', 'legitimate_interest')).toBe(false)
    expect(isColdEmailBlockedByMarket('consent_required', 'email', 'legitimate_interest')).toBe(true)
    expect(isColdEmailBlockedByMarket(null, 'email', 'opt_out')).toBe(true)

    expect(consentFallbackChannel({ linkedinUrl: 'https://linkedin.com/in/ada' })).toBe('linkedin')
    expect(consentFallbackChannel({ linkedinUrl: '  ' })).toBe('call')
    expect(consentFallbackChannel({ linkedinUrl: null })).toBe('call')
  })

  it('derives effective policy from single rehab state and migrates legacy policy rows without stranding', () => {
    // Active rehab overrides configured auto/50 to effective manual/10
    const duringRehab = deriveEffectivePolicy({
      policy: { trustLevel: 'auto', vetoMinutes: 30, dailyCap: 50 },
      rehabState: { inRehab: true, rehabReason: 'Bounce anomaly' },
    })
    expect(duringRehab.trustLevel).toBe('manual')
    expect(duringRehab.dailyCap).toBe(10)
    expect(duringRehab.inRehab).toBe(true)
    expect(duringRehab.configuredTrustLevel).toBe('auto')
    expect(duringRehab.configuredDailyCap).toBe(50)

    // Recovery restores configured trust/cap immediately
    const recovered = deriveEffectivePolicy({
      policy: { trustLevel: 'auto', vetoMinutes: 30, dailyCap: 50 },
      rehabState: { inRehab: false, rehabReason: null },
    })
    expect(recovered.trustLevel).toBe('auto')
    expect(recovered.dailyCap).toBe(50)
    expect(recovered.inRehab).toBe(false)

    // Legacy row stranded with rehabSince + preRehab* recovers immediately once rehabState is inactive
    const legacyRecovered = deriveEffectivePolicy({
      policy: {
        trustLevel: 'manual',
        dailyCap: 10,
        rehabSince: '2026-11-01T00:00:00.000Z',
        rehabReason: 'Old rehab',
        preRehabTrustLevel: 'auto',
        preRehabDailyCap: 40,
      },
      rehabState: { inRehab: false },
    })
    expect(legacyRecovered.trustLevel).toBe('auto')
    expect(legacyRecovered.dailyCap).toBe(40)
    expect(legacyRecovered.inRehab).toBe(false)

    // Legacy row without a rehabState yet still enforces rehab until migrated
    const legacyNoState = deriveEffectivePolicy({
      policy: {
        trustLevel: 'manual',
        dailyCap: 10,
        rehabSince: '2026-11-01T00:00:00.000Z',
        rehabReason: 'Legacy rehab',
        preRehabTrustLevel: 'veto_15m',
        preRehabDailyCap: 35,
      },
      rehabState: null,
    })
    expect(legacyNoState.trustLevel).toBe('manual')
    expect(legacyNoState.dailyCap).toBe(10)
    expect(legacyNoState.inRehab).toBe(true)
    expect(legacyNoState.configuredTrustLevel).toBe('veto_15m')
    expect(legacyNoState.configuredDailyCap).toBe(35)
  })

  it('approves on veto timer only when pending, deadline matches timer data, and deadline is in the past', () => {
    const deadline = '2026-12-02T12:00:00.000Z'
    const past = Date.parse('2026-12-02T12:00:01.000Z')
    const exact = Date.parse('2026-12-02T12:00:00.000Z')
    const future = Date.parse('2026-12-02T11:59:59.000Z')

    expect(
      shouldApproveOnVetoTimer({ status: 'pending', storedDeadline: deadline, timerDeadline: deadline, nowMs: past }),
    ).toBe(true)
    expect(
      shouldApproveOnVetoTimer({ status: 'pending', storedDeadline: deadline, timerDeadline: deadline, nowMs: exact }),
    ).toBe(true)
    // Future deadline must NOT approve
    expect(
      shouldApproveOnVetoTimer({ status: 'pending', storedDeadline: deadline, timerDeadline: deadline, nowMs: future }),
    ).toBe(false)
    // Stale timer with mismatched deadline must NOT approve
    expect(
      shouldApproveOnVetoTimer({
        status: 'pending',
        storedDeadline: '2026-12-02T14:00:00.000Z',
        timerDeadline: deadline,
        nowMs: Date.parse('2026-12-02T15:00:00.000Z'),
      }),
    ).toBe(false)
    // A pre-upgrade timer fires at its deadline; the same instant written differently still matches
    expect(
      shouldApproveOnVetoTimer({ status: 'pending', storedDeadline: deadline, timerDeadline: '2026-12-02T12:00:00Z', nowMs: past }),
    ).toBe(true)
    // Cleared deadline (rehab/manual) or missing timer deadline must NOT approve
    expect(
      shouldApproveOnVetoTimer({ status: 'pending', storedDeadline: null, timerDeadline: deadline, nowMs: past }),
    ).toBe(false)
    expect(
      shouldApproveOnVetoTimer({ status: 'pending', storedDeadline: deadline, timerDeadline: null, nowMs: past }),
    ).toBe(false)
    // Non-pending proposal must NOT approve
    expect(
      shouldApproveOnVetoTimer({ status: 'rejected', storedDeadline: deadline, timerDeadline: deadline, nowMs: past }),
    ).toBe(false)
  })

  it('enforces strict ISO date-time validation (rejecting Feb 31) and fills collectedAt when omitted', () => {
    expect(isStrictIsoDateTime('2026-02-28T10:00:00Z')).toBe(true)
    expect(isStrictIsoDateTime('2024-02-29T10:00:00+02:00')).toBe(true)
    expect(isStrictIsoDateTime('2026-02-31T10:00:00Z')).toBe(false)
    expect(isStrictIsoDateTime('2026-02-29T10:00:00Z')).toBe(false)
    expect(isStrictIsoDateTime('2026-04-31T10:00:00Z')).toBe(false)

    const fallbackNow = '2026-12-02T12:00:00.000Z'
    const parsed = validateDossierFactList(
      [
        {
          kind: 'specific',
          text: 'Opened new hub in Munich.',
          sourceUrl: 'https://example.de/news',
          confidence: 0.9,
          collectedBy: 'signals-places',
        },
      ],
      fallbackNow,
    )
    expect(parsed[0]?.collectedAt).toBe(fallbackNow)

    expect(() =>
      validateDossierFactList([
        {
          kind: 'specific',
          text: 'Impossible calendar timestamp',
          sourceUrl: 'https://example.de/news',
          confidence: 0.9,
          collectedBy: 'signals-places',
          collectedAt: '2026-02-31T10:00:00Z',
        },
      ]),
    ).toThrow(/valid ISO date-time/i)
  })

  it('enforces 90-day domain contact cap boundary and normalizes blocklist entries', () => {
    const now = Date.parse('2026-12-02T12:00:00.000Z')
    expect(isWithinContactCapWindow(now - 89 * DAY_MS, now)).toBe(true)
    expect(isWithinContactCapWindow(now - 91 * DAY_MS, now)).toBe(false)
    expect(normalizeBlocklistValue('domain', 'https://www.Rival.DE/pricing')).toBe('rival.de')
    expect(normalizeBlocklistValue('place_type', ' Government Office ')).toBe('government_office')
  })
})
