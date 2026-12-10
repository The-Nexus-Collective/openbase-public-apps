import { describe, expect, it } from 'vitest'
import type { CoachContextItem } from '../coach.collections'
import {
  containsMoney,
  detectBriefConflicts,
  gate,
  splitSentences,
  tokenJaccard,
  type GateShownCard,
} from '../server/gate'
import { emptySalesState } from '../server/modes/sales'
import { parseLiveTickOutput, parseReportOutput, type TranscriptLine } from '../server/schemas'

const baseContext: CoachContextItem[] = [
  { id: 'K1', kind: 'market_facts', title: 'Confirmed pricing', content: 'Standard plan is 199 EUR per month.', source: 'market@1', status: 'approved' },
  { id: 'K2', kind: 'brief_facts', title: 'Team brief', content: 'Enterprise onboarding starts at 490 EUR.', source: 'coachBriefs:b1', status: 'brief' },
  { id: 'K3', kind: 'market_profile', title: 'Website scrape', content: 'Draft pricing 99 EUR.', source: 'market@1', status: 'research' },
  { id: 'K4', kind: 'deal', title: 'Deal ACME', content: 'Open deal, Q2 close.', source: 'deal@1', status: 'record' },
  { id: 'K5', kind: 'market_facts', title: 'Old sheet', content: 'Outdated 2024 list.', source: 'market@1', status: 'stale' },
]

const validCard = {
  show: true,
  category: 'impact' as const,
  title: 'Quantify lost requests',
  say: 'How many inquiries drop through each week right now?',
  reason: 'Establish frequency before proposing a workflow.',
  evidence: [2],
  sources: ['K4'],
  expiresAfter: 10,
}

const existingSeqs = new Set([1, 2, 3, 4])

describe('coach gate', () => {
  it('allows a valid card and clamps harmless title/reason overflows', () => {
    const res = gate({
      candidate: {
        ...validCard,
        title: 'A'.repeat(90),
        reason: 'B'.repeat(280),
      },
      existingSeqs,
      context: baseContext,
      recentShown: [],
    })
    expect(res.decision).toBe('shown')
    expect(res.reason).toBeNull()
    expect(res.card?.title.length).toBe(70)
    expect(res.card?.reason.length).toBe(240)
  })

  it('suppresses schema_invalid candidates', () => {
    expect(gate({ candidate: null, existingSeqs, context: baseContext, recentShown: [] }).reason).toBe('schema_invalid')
    expect(gate({ candidate: { ...validCard, category: 'bogus' }, existingSeqs, context: baseContext, recentShown: [] }).reason).toBe('schema_invalid')
    expect(gate({ candidate: { ...validCard, say: '   ' }, existingSeqs, context: baseContext, recentShown: [] }).reason).toBe('schema_invalid')
  })

  it('suppresses model_declined when show is false', () => {
    const res = gate({
      candidate: { ...validCard, show: false, title: '', say: '' },
      existingSeqs,
      context: baseContext,
      recentShown: [],
    })
    expect(res.decision).toBe('suppressed')
    expect(res.reason).toBe('model_declined')
  })

  it('suppresses too_long for more than two sentences or more than 220 chars', () => {
    const threeSentences = gate({
      candidate: { ...validCard, say: 'First point here. Second point here. Third question here?' },
      existingSeqs,
      context: baseContext,
      recentShown: [],
    })
    expect(threeSentences.reason).toBe('too_long')

    const tooManyChars = gate({
      candidate: { ...validCard, say: `${'word '.repeat(50)}?` },
      existingSeqs,
      context: baseContext,
      recentShown: [],
    })
    expect(tooManyChars.reason).toBe('too_long')

    // Abbreviations and decimals do not count as extra sentence boundaries.
    const withAbbrev = gate({
      candidate: { ...validCard, say: 'Zum Beispiel ca. 1,5 Stunden pro Woche, z.B. am Montag? Wie oft kommt das vor?' },
      existingSeqs,
      context: baseContext,
      recentShown: [],
    })
    expect(withAbbrev.decision).toBe('shown')
  })

  it('suppresses no_evidence and unknown_evidence', () => {
    expect(
      gate({ candidate: { ...validCard, evidence: [] }, existingSeqs, context: baseContext, recentShown: [] }).reason,
    ).toBe('no_evidence')

    expect(
      gate({ candidate: { ...validCard, evidence: [2, 99] }, existingSeqs, context: baseContext, recentShown: [] }).reason,
    ).toBe('unknown_evidence')
  })

  it('suppresses unknown_context and stale_context', () => {
    expect(
      gate({ candidate: { ...validCard, sources: ['K99'] }, existingSeqs, context: baseContext, recentShown: [] }).reason,
    ).toBe('unknown_context')

    expect(
      gate({ candidate: { ...validCard, sources: ['K5'] }, existingSeqs, context: baseContext, recentShown: [] }).reason,
    ).toBe('stale_context')
  })

  it('enforces unapproved_fact for pricing, money amounts, and research sources', () => {
    expect(
      gate({
        candidate: { ...validCard, category: 'pricing', sources: ['K4'] },
        existingSeqs,
        context: baseContext,
        recentShown: [],
      }).reason,
    ).toBe('unapproved_fact')

    expect(
      gate({
        candidate: { ...validCard, category: 'discovery', say: 'Would 199 EUR per month fit your budget?', sources: [] },
        existingSeqs,
        context: baseContext,
        recentShown: [],
      }).reason,
    ).toBe('unapproved_fact')

    expect(
      gate({
        candidate: { ...validCard, category: 'pricing', sources: ['K1', 'K3'] },
        existingSeqs,
        context: baseContext,
        recentShown: [],
      }).reason,
    ).toBe('unapproved_fact')

    expect(
      gate({
        candidate: { ...validCard, category: 'pricing', say: 'Our standard plan is 199 EUR per month — does that fit your range?', sources: ['K1'] },
        existingSeqs,
        context: baseContext,
        recentShown: [],
      }).decision,
    ).toBe('shown')

    expect(
      gate({
        candidate: { ...validCard, category: 'pricing', say: 'Onboarding starts at 490 EUR — how does that compare to your current setup?', sources: ['K2'] },
        existingSeqs,
        context: baseContext,
        recentShown: [],
      }).decision,
    ).toBe('shown')
  })

  it('suppresses duplicate cards within the last 3 shown and allows older ones', () => {
    const shown: GateShownCard[] = [
      { category: 'impact', title: 'Quantify lost requests', say: 'How many inquiries drop through each week right now?' },
    ]
    const dup = gate({
      candidate: {
        ...validCard,
        title: 'Quantify lost requests',
        say: 'How many inquiries drop through each week right now please?',
      },
      existingSeqs,
      context: baseContext,
      recentShown: shown,
    })
    expect(dup.reason).toBe('duplicate')

    const olderWindow: GateShownCard[] = [
      shown[0]!,
      { category: 'discovery', title: 'Check workflow', say: 'Walk me through Monday morning.' },
      { category: 'objection', title: 'Clarify concern', say: 'What part feels risky?' },
      { category: 'next_step', title: 'Agree trial', say: 'Should we run a two-week pilot?' },
    ]
    const allowed = gate({
      candidate: validCard,
      existingSeqs,
      context: baseContext,
      recentShown: olderWindow,
    })
    expect(allowed.decision).toBe('shown')
  })

  it('suppresses stale_state when signaled', () => {
    const res = gate({
      candidate: validCard,
      existingSeqs,
      context: baseContext,
      recentShown: [],
      staleState: true,
    })
    expect(res.reason).toBe('stale_state')
  })
})

describe('gate helpers', () => {
  it('detects money without tripping on ordinary counts', () => {
    expect(containsMoney('It costs 199 EUR per month')).toBe(true)
    expect(containsMoney('Setup is €490')).toBe(true)
    expect(containsMoney('About 1.500 all-in')).toBe(true)
    expect(containsMoney('We handle 1.500 Kunden every week')).toBe(false)
    expect(containsMoney('About 30 Minuten per call')).toBe(false)
  })

  it('computes token Jaccard and splits sentences', () => {
    expect(tokenJaccard('hello world', 'hello world')).toBe(1)
    expect(tokenJaccard('alpha beta', 'gamma delta')).toBe(0)
    expect(splitSentences('One? Two! Three.')).toHaveLength(3)
    expect(splitSentences('Costs e.g. 1.5x less. Ready to test?')).toHaveLength(2)
  })

  it('detects price conflicts between team brief and approved facts', () => {
    const warnings = detectBriefConflicts(
      'Starter package is 299 EUR per month.\nSupport includes phone.',
      'Starter package costs 199 EUR per month.\nEnterprise is 990 EUR.',
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({ kind: 'conflict', topic: 'starter' })

    const noConflict = detectBriefConflicts(
      'Starter package is 199 EUR per month.',
      'Starter package costs 199 EUR per month.',
    )
    expect(noConflict).toEqual([])
  })
})

describe('model output parsers', () => {
  it('parses live tick output and drops state entries with unknown evidence', () => {
    const prev = emptySalesState()
    const parsed = parseLiveTickOutput(
      {
        state: {
          ...prev,
          phase: 'discovery',
          topic: 'reporting',
          problems: [
            { text: 'Manual export takes 3h/week', kind: 'customer_claim', evidence: ['S2'] },
            { text: 'Hallucinated problem', kind: 'fact', evidence: [999] },
          ],
        },
        card: {
          ...validCard,
          evidence: ['S2'],
        },
      },
      new Set([1, 2, 3]),
      prev,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.data.state.problems).toHaveLength(1)
    expect(parsed.data.state.problems[0]?.evidence).toEqual([2])
    expect(parsed.data.card.evidence).toEqual([2])
  })

  it('parses report output and drops points whose evidence seqs are invalid', () => {
    const lines: TranscriptLine[] = [
      { seq: 1, side: 'other', name: 'Alex', text: 'We spend 4 hours every Friday reconciling invoices.' },
      { seq: 2, side: 'self', name: 'Sam', text: 'Let us review a pilot next Tuesday.' },
    ]
    const parsed = parseReportOutput(
      {
        summary: 'Good discovery call.',
        strengths: [
          { text: 'Uncovered clear time sink', evidence: [1] },
          { text: 'Unsupported claim', evidence: [42] },
          { text: 'No evidence claim', evidence: [] },
        ],
        missed: [],
        mustAsk: [
          { question: 'What is the current process?', asked: true, evidence: [1] },
          { question: 'Who signs off?', asked: true, evidence: [99] },
        ],
        nextTime: [{ text: 'Confirm decision maker', evidence: [2] }],
        openQuestions: [{ text: 'Budget owner unclear', evidence: [1] }],
        nextSteps: [
          { text: 'Run pilot review', due: '2026-12-15', evidence: [2] },
          { text: 'Bad due date normalized', due: 'next week', evidence: [2] },
        ],
        facts: [{ text: '4 hours/week spent on invoice reconciliation', evidence: [1] }],
      },
      lines,
      ['What is the current process?', 'Who signs off?'],
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.data.strengths).toHaveLength(1)
    expect(parsed.data.strengths[0]?.evidence[0]?.text).toContain('reconciling invoices')
    expect(parsed.data.mustAsk).toEqual([
      { question: 'What is the current process?', asked: true, evidence: [{ seq: 1, side: 'other', name: 'Alex', text: 'We spend 4 hours every Friday reconciling invoices.' }] },
      { question: 'Who signs off?', asked: false, evidence: [] },
    ])
    expect(parsed.data.nextSteps[0]?.due).toBe('2026-12-15')
    expect(parsed.data.nextSteps[1]?.due).toBeNull()
    expect(parsed.data.facts).toHaveLength(1)
  })
})

describe('rolling state', () => {
  it('keeps an earlier goal whose lines left the window, and still drops new entries with invented evidence', () => {
    const previous = { ...emptySalesState(), goals: [{ text: 'Cut onboarding to one week', kind: 'customer_claim' as const, evidence: [3] }] }
    const window = new Set([41, 42, 43])
    const parsed = parseLiveTickOutput(
      {
        state: {
          phase: 'discovery',
          topic: 'onboarding',
          goals: [
            { text: 'Cut onboarding to one week', kind: 'customer_claim', evidence: [3] },
            { text: 'Invented goal', kind: 'fact', evidence: [7] },
          ],
          problems: [{ text: 'Two tools for one job', kind: 'customer_claim', evidence: [42] }],
        },
        card: { show: false, category: 'discovery', title: '', say: '', reason: '', evidence: [], sources: [], expiresAfter: 12 },
      },
      window,
      previous,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.data.state.goals.map((g) => g.text)).toEqual(['Cut onboarding to one week'])
    expect(parsed.data.state.problems).toHaveLength(1)
  })
})
