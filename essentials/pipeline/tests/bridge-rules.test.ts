import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import {
  buildIdempotencyKey,
  mapPipelineChannelToConsentChannel,
  mapPipelineStageToCrmStage,
  mapPipelineTouchToActivityKind,
  sanitizeMoveError,
  toCrmMinorAmount,
  type CrmStageInfo,
} from '../server/bridge'

const DEFAULT_CRM_STAGES: CrmStageInfo[] = [
  {
    pipeline: 'sales',
    key: 'qualified',
    order: 10,
    probability: 20,
    kind: 'open',
    labels: { en: 'Qualified', de: 'Qualifiziert', pl: 'Zakwalifikowana', nb: 'Kvalifisert' },
  },
  {
    pipeline: 'sales',
    key: 'proposal',
    order: 20,
    probability: 50,
    kind: 'open',
    labels: { en: 'Proposal', de: 'Angebot', pl: 'Oferta', nb: 'Tilbud' },
  },
  {
    pipeline: 'sales',
    key: 'negotiation',
    order: 30,
    probability: 80,
    kind: 'open',
    labels: { en: 'Negotiation', de: 'Verhandlung', pl: 'Negocjacje', nb: 'Forhandling' },
  },
  {
    pipeline: 'sales',
    key: 'won',
    order: 40,
    probability: 100,
    kind: 'won',
    labels: { en: 'Won', de: 'Gewonnen', pl: 'Wygrana', nb: 'Vunnet' },
  },
  {
    pipeline: 'sales',
    key: 'lost',
    order: 50,
    probability: 0,
    kind: 'lost',
    labels: { en: 'Lost', de: 'Verloren', pl: 'Przegrana', nb: 'Tapt' },
  },
]

describe('OpenCRM bridge pure helpers', () => {
  it('maps Pipeline deal stages to OpenCRM stages by kind, key and order', () => {
    expect(mapPipelineStageToCrmStage('discovery', DEFAULT_CRM_STAGES)?.key).toBe('qualified')
    expect(mapPipelineStageToCrmStage('proposal', DEFAULT_CRM_STAGES)?.key).toBe('proposal')
    expect(mapPipelineStageToCrmStage('negotiation', DEFAULT_CRM_STAGES)?.key).toBe('negotiation')
    expect(mapPipelineStageToCrmStage('won', DEFAULT_CRM_STAGES)?.key).toBe('won')
    expect(mapPipelineStageToCrmStage('lost', DEFAULT_CRM_STAGES)?.key).toBe('lost')

    const simpleDefaultStages: CrmStageInfo[] = [
      { ...DEFAULT_CRM_STAGES[0]!, key: 'new', order: 10, probability: 10, kind: 'open' },
      { ...DEFAULT_CRM_STAGES[1]!, key: 'quoted', order: 20, probability: 50, kind: 'open' },
      { ...DEFAULT_CRM_STAGES[3]!, key: 'won', order: 30, probability: 100, kind: 'won' },
      { ...DEFAULT_CRM_STAGES[4]!, key: 'lost', order: 40, probability: 0, kind: 'lost' },
    ]
    expect(mapPipelineStageToCrmStage('discovery', simpleDefaultStages)?.key).toBe('new')
    expect(mapPipelineStageToCrmStage('proposal', simpleDefaultStages)?.key).toBe('quoted')
    expect(mapPipelineStageToCrmStage('negotiation', simpleDefaultStages)?.key).toBe('quoted')
    expect(mapPipelineStageToCrmStage('won', simpleDefaultStages)?.key).toBe('won')
    expect(mapPipelineStageToCrmStage('lost', simpleDefaultStages)?.key).toBe('lost')

    const customStages: CrmStageInfo[] = [
      { ...DEFAULT_CRM_STAGES[0]!, key: 'stage_a', order: 1, kind: 'open' },
      { ...DEFAULT_CRM_STAGES[1]!, key: 'stage_b', order: 2, kind: 'open' },
    ]
    expect(mapPipelineStageToCrmStage('discovery', customStages)?.key).toBe('stage_a')
    expect(mapPipelineStageToCrmStage('negotiation', customStages)?.key).toBe('stage_b')
    expect(mapPipelineStageToCrmStage('won', customStages)).toBeNull()
  })

  it('converts Pipeline major-unit deal amounts to OpenCRM minor units with 3-letter currency', () => {
    expect(toCrmMinorAmount(undefined, undefined)).toEqual({ ok: true, value: null })
    expect(toCrmMinorAmount(null, 'EUR')).toEqual({ ok: true, value: null })
    expect(toCrmMinorAmount(1250.5, 'eur')).toEqual({ ok: true, value: { amount: 125050, currency: 'EUR' } })
    expect(toCrmMinorAmount(0, null)).toEqual({ ok: true, value: { amount: 0, currency: 'EUR' } })
    expect(toCrmMinorAmount(100, 'BITCOIN')).toEqual({ ok: false, reason: 'invalid_currency' })
    expect(toCrmMinorAmount(-5, 'EUR')).toEqual({ ok: false, reason: 'invalid_amount' })
  })

  it('maps channels and touches to OpenCRM consent channels and activity kinds', () => {
    expect(mapPipelineChannelToConsentChannel('email')).toBe('email')
    expect(mapPipelineChannelToConsentChannel('call')).toBe('phone')
    expect(mapPipelineChannelToConsentChannel('linkedin')).toBeNull()

    expect(mapPipelineTouchToActivityKind('email', 'sent')).toBe('email')
    expect(mapPipelineTouchToActivityKind('call', 'note')).toBe('call')
    expect(mapPipelineTouchToActivityKind('email', 'meeting_booked')).toBe('meeting')
    expect(mapPipelineTouchToActivityKind('linkedin', 'note')).toBe('note')
    expect(mapPipelineTouchToActivityKind('linkedin', 'replied')).toBe('touch')
  })

  it('builds safe idempotency keys and strips PII from move error strings', () => {
    expect(buildIdempotencyKey('move-lead', 'id with spaces!')).toBe('move-lead:id_with_spaces_')
    const conflictErr = new OpenBaseError(409, 'conflict', 'alice@secret.io already belongs to another person')
    const sanitized = sanitizeMoveError(conflictErr)
    expect(sanitized.status).toBe('conflict')
    expect(sanitized.reason).not.toContain('alice@secret.io')

    const ambiguousErr = new OpenBaseError(
      409,
      'conflict',
      'Multiple people match',
      ['person: pass an explicit person reference'],
      { reason: 'ambiguous', candidates: ['p1', 'p2'] },
    )
    expect(sanitizeMoveError(ambiguousErr)).toEqual({ status: 'conflict', reason: 'ambiguous_person' })
  })
})
