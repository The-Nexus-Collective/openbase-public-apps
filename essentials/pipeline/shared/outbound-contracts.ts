import { defineContract, type ContractDefinition } from '@openbase/app-sdk'
import {
  ACCOUNT_TIERS,
  BUYING_ROLES,
  DOSSIER_FACT_KINDS,
  DOMAIN_ELIGIBILITY_REASONS,
  LEAD_BASES,
  MESSAGE_CHANNELS,
  STAGE_TYPES,
  SUPPRESSION_STATES,
  TOUCH_KINDS,
} from './contracts'

export const TARGET_ACCOUNT_STATUSES = ['prospect', 'signaled', 'qualified', 'customer', 'disqualified'] as const
export type TargetAccountStatus = (typeof TARGET_ACCOUNT_STATUSES)[number]

export const OUTBOUND_LEAD_STATUSES = ['new', 'engaged', 'qualified', 'suppressed', 'closed'] as const
export type OutboundLeadStatus = (typeof OUTBOUND_LEAD_STATUSES)[number]

const DOSSIER_FACT_ITEM_SCHEMA = {
  type: 'object' as const,
  properties: {
    kind: { type: 'string' as const, enum: [...DOSSIER_FACT_KINDS] },
    text: { type: 'string' as const, minLength: 1, maxLength: 500 },
    sourceUrl: { type: 'string' as const, format: 'uri' as const, maxLength: 500 },
    confidence: { type: 'number' as const, minimum: 0, maximum: 1 },
    collectedBy: { type: 'string' as const, minLength: 1, maxLength: 80 },
    collectedAt: { type: 'string' as const, format: 'date-time' as const },
  },
  required: ['kind', 'text', 'sourceUrl', 'confidence', 'collectedBy', 'collectedAt'],
}

const DOSSIER_FACTS_SCHEMA = {
  type: 'array' as const,
  maxItems: 50,
  items: DOSSIER_FACT_ITEM_SCHEMA,
}

export const targetAccountContract: ContractDefinition = defineContract({
  label: {
    en: 'target accounts',
    de: 'Zielunternehmen',
    pl: 'konta docelowe',
    nb: 'målkontoer',
  },
  fields: {
    organization: { type: 'ref', ref: 'organization@1', required: true },
    market: { type: 'ref', ref: 'market@1' },
    owner: { type: 'person' },
    tier: { type: 'enum', values: [...ACCOUNT_TIERS] },
    intentScore: { type: 'number' },
    summary: { type: 'text' },
    dossierReady: { type: 'boolean' },
    dossierReadyAt: { type: 'datetime' },
    outboundStatus: { type: 'enum', values: [...TARGET_ACCOUNT_STATUSES], required: true },
    legacyAccount: { type: 'ref', ref: 'account@1' },
  },
  actions: {
    upsert: {
      description:
        'Creates or updates the outbound view of one organization@1 in one market@1 (unique per organization and market).',
      apps: true,
      input: {
        type: 'object',
        properties: {
          organization: { type: 'string', ref: 'organization@1' },
          market: { type: 'string', ref: 'market@1' },
          tier: { type: 'string', enum: [...ACCOUNT_TIERS] },
          summary: { type: 'string', maxLength: 2_000 },
          owner: { type: 'string', format: 'uuid' },
        },
        required: ['organization'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'target-account@1' },
          created: { type: 'boolean' },
        },
        required: ['id', 'created'],
      },
    },
    signal: {
      description:
        'Appends a buying or product signal to a target account journal and recalculates its intent score and outbound status.',
      apps: true,
      target: 'targetAccount',
      input: {
        type: 'object',
        properties: {
          targetAccount: { type: 'string', ref: 'target-account@1' },
          kind: { type: 'string', minLength: 1, maxLength: 80 },
          source: { type: 'string', minLength: 1, maxLength: 80 },
          weight: { type: 'number', minimum: -100, maximum: 100 },
          summary: { type: 'string', minLength: 1, maxLength: 1_000 },
          sourceUrl: { type: 'string', format: 'uri', maxLength: 500 },
        },
        required: ['targetAccount', 'kind', 'source', 'summary'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'target-account@1' },
          intentScore: { type: 'number' },
        },
        required: ['id', 'intentScore'],
      },
    },
    addFacts: {
      description:
        'Appends sourced dossier facts with provenance and confidence to a target account and marks its dossier ready.',
      optional: true,
      apps: true,
      target: 'targetAccount',
      input: {
        type: 'object',
        properties: {
          targetAccount: { type: 'string', ref: 'target-account@1' },
          facts: DOSSIER_FACTS_SCHEMA,
        },
        required: ['targetAccount', 'facts'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'target-account@1' },
          added: { type: 'number', integer: true, minimum: 0 },
        },
        required: ['id', 'added'],
      },
    },
  },
  states: {
    prospect: {},
    signaled: {},
    qualified: {},
    customer: {},
    disqualified: { final: true },
  },
  events: {
    signaled: { when: 'enters signaled' },
    qualified: { when: 'enters qualified' },
    changed: {},
  },
})

export const leadV2Contract: ContractDefinition = defineContract({
  label: {
    en: 'leads',
    de: 'Leads',
    pl: 'leady',
    nb: 'leads',
  },
  fields: {
    person: { type: 'ref', ref: 'person@1', required: true },
    organization: { type: 'ref', ref: 'organization@1' },
    targetAccount: { type: 'ref', ref: 'target-account@1' },
    email: { type: 'string', required: true },
    market: { type: 'ref', ref: 'market@1' },
    owner: { type: 'person' },
    role: { type: 'enum', values: [...BUYING_ROLES] },
    stage: { type: 'enum', values: [...OUTBOUND_LEAD_STATUSES], required: true },
    stageType: { type: 'enum', values: [...STAGE_TYPES] },
    score: { type: 'number' },
    scoreReasons: { type: 'text' },
    responseDue: { type: 'datetime' },
    legalBasis: { type: 'enum', values: [...LEAD_BASES] },
    suppression: { type: 'enum', values: [...SUPPRESSION_STATES] },
    clickId: { type: 'string' },
    clickNetwork: { type: 'string' },
    message: { type: 'ref', ref: 'message@1' },
    dossierRequestedAt: { type: 'datetime' },
    legacyLead: { type: 'ref', ref: 'lead@1' },
  },
  actions: {
    ingest: {
      description:
        'Upserts the person and organization in OpenCRM first, links the affiliation, enforces per-address suppressions and creates or updates the outbound lead@2 record.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          email: { type: 'string', minLength: 3, maxLength: 254 },
          name: { type: 'string', minLength: 1, maxLength: 160 },
          companyName: { type: 'string', minLength: 1, maxLength: 200 },
          domain: { type: 'string', minLength: 3, maxLength: 253 },
          market: { type: 'string', ref: 'market@1' },
          jobTitle: { type: 'string', maxLength: 160 },
          role: { type: 'string', enum: [...BUYING_ROLES] },
          linkedinUrl: { type: 'string', format: 'uri', maxLength: 500 },
          basis: { type: 'string', enum: [...LEAD_BASES] },
          source: { type: 'string', maxLength: 80 },
          clickId: { type: 'string', maxLength: 200 },
          clickNetwork: { type: 'string', maxLength: 40 },
          message: { type: 'string', ref: 'message@1' },
          dossier: DOSSIER_FACTS_SCHEMA,
        },
        required: ['email', 'name'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'lead@2' },
          person: { type: 'string', ref: 'person@1' },
          organization: { type: ['string', 'null'], ref: 'organization@1' },
          targetAccount: { type: ['string', 'null'], ref: 'target-account@1' },
          suppressed: { type: 'boolean' },
        },
        required: ['id', 'person', 'suppressed'],
      },
    },
    touch: {
      description:
        'Appends an outbound or inbound interaction to the lead journal, writes an idempotent activity@1 entry in OpenCRM, and recalculates score and stage.',
      apps: true,
      target: 'lead',
      input: {
        type: 'object',
        properties: {
          lead: { type: 'string', ref: 'lead@2' },
          channel: { type: 'string', enum: [...MESSAGE_CHANNELS] },
          direction: { type: 'string', enum: ['outbound', 'inbound'] },
          kind: { type: 'string', enum: [...TOUCH_KINDS] },
          subject: { type: 'string', maxLength: 300 },
          summary: { type: 'string', minLength: 1, maxLength: 2_000 },
          externalId: { type: 'string', maxLength: 200 },
          message: { type: 'string', ref: 'message@1' },
        },
        required: ['lead', 'channel', 'direction', 'kind', 'summary'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'lead@2' },
          touchId: { type: 'string', minLength: 1, maxLength: 100 },
          suppressed: { type: 'boolean' },
        },
        required: ['id', 'touchId', 'suppressed'],
      },
    },
    propose: {
      description:
        'Checks per-address suppression, person@1.mayContact in OpenCRM and market trust policy, then submits a proposed next action into the approval queue.',
      apps: true,
      target: 'lead',
      input: {
        type: 'object',
        properties: {
          lead: { type: 'string', ref: 'lead@2' },
          channel: { type: 'string', enum: [...MESSAGE_CHANNELS] },
          kind: { type: 'string', minLength: 1, maxLength: 80 },
          subject: { type: 'string', maxLength: 300 },
          body: { type: 'string', minLength: 1, maxLength: 20_000 },
          rationale: { type: 'string', maxLength: 1_000 },
          senderAddress: { type: 'string', maxLength: 254 },
          message: { type: 'string', ref: 'message@1' },
        },
        required: ['lead', 'channel', 'kind', 'body'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'lead@2' },
          proposalId: { type: ['string', 'null'] },
          status: { type: 'string', enum: ['pending', 'approved', 'blocked'] },
          reason: { type: ['string', 'null'] },
        },
        required: ['id', 'status'],
      },
    },
    suppress: {
      description: 'Adds an email address or domain to the workspace-wide suppression list and stops pending proposals.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          email: { type: 'string', minLength: 3, maxLength: 254 },
          domain: { type: 'string', minLength: 3, maxLength: 253 },
          reason: { type: 'string', enum: ['unsubscribe', 'hard_bounce', 'complaint', 'manual'] },
          note: { type: 'string', maxLength: 500 },
        },
        required: ['reason'],
      },
      rules: [{ rule: 'atLeastOne', fields: ['email', 'domain'] }],
      output: {
        type: 'object',
        properties: {
          suppressedLeads: { type: 'number', integer: true, minimum: 0 },
        },
        required: ['suppressedLeads'],
      },
    },
    checkSuppression: {
      description: 'Checks whether an email address or its domain is currently suppressed before any external send.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          email: { type: 'string', minLength: 3, maxLength: 254 },
        },
        required: ['email'],
      },
      output: {
        type: 'object',
        properties: {
          suppressed: { type: 'boolean' },
          reason: { type: ['string', 'null'] },
        },
        required: ['suppressed'],
      },
    },
    proposalStatus: {
      description: 'Reads the current approval status and approved subject/body of a proposal created via propose.',
      optional: true,
      apps: true,
      input: {
        type: 'object',
        properties: {
          proposalId: { type: 'string', minLength: 1, maxLength: 120 },
        },
        required: ['proposalId'],
      },
      output: {
        type: 'object',
        properties: {
          proposalId: { type: 'string', minLength: 1, maxLength: 120 },
          status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'executed', 'blocked', 'not_found'] },
          subject: { type: ['string', 'null'] },
          body: { type: ['string', 'null'] },
          reason: { type: ['string', 'null'] },
        },
        required: ['proposalId', 'status'],
      },
    },
    dossier: {
      description:
        'Returns the sourced dossier facts (with source URL and confidence) attached to a lead@2 and its target account.',
      optional: true,
      apps: true,
      target: 'lead',
      input: {
        type: 'object',
        properties: {
          lead: { type: 'string', ref: 'lead@2' },
        },
        required: ['lead'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'lead@2' },
          facts: DOSSIER_FACTS_SCHEMA,
        },
        required: ['id', 'facts'],
      },
    },
    checkDomain: {
      description:
        'Checks whether a company domain is eligible to be sourced in a market (not already in pipeline, in cooldown, contacted within 90 days, blocked or suppressed).',
      optional: true,
      apps: true,
      input: {
        type: 'object',
        properties: {
          market: { type: 'string', ref: 'market@1' },
          domain: { type: 'string', minLength: 3, maxLength: 253 },
          placeTypes: {
            type: 'array',
            maxItems: 50,
            items: { type: 'string', maxLength: 80 },
          },
        },
        required: ['market', 'domain'],
      },
      output: {
        type: 'object',
        properties: {
          eligible: { type: 'boolean' },
          reason: { type: ['string', 'null'], enum: [...DOMAIN_ELIGIBILITY_REASONS] },
        },
        required: ['eligible', 'reason'],
      },
    },
    policyStats: {
      description:
        'Returns 30-day approval-queue decision counts (approved unchanged, approved edited, rejected) per channel and proposal kind, plus 30-day delivery totals (sends, bounces, unsubscribes) for a market.',
      optional: true,
      apps: true,
      input: {
        type: 'object',
        properties: {
          market: { type: 'string', ref: 'market@1' },
        },
        required: ['market'],
      },
      output: {
        type: 'object',
        properties: {
          windowDays: { type: 'number', integer: true, minimum: 1 },
          policies: {
            type: 'array',
            maxItems: 100,
            items: {
              type: 'object',
              properties: {
                channel: { type: 'string', enum: [...MESSAGE_CHANNELS] },
                kind: { type: 'string', maxLength: 80 },
                approvedUnchanged: { type: 'number', integer: true, minimum: 0 },
                approvedEdited: { type: 'number', integer: true, minimum: 0 },
                rejected: { type: 'number', integer: true, minimum: 0 },
              },
              required: ['channel', 'kind', 'approvedUnchanged', 'approvedEdited', 'rejected'],
            },
          },
          sends: { type: 'number', integer: true, minimum: 0 },
          bounces: { type: 'number', integer: true, minimum: 0 },
          unsubscribes: { type: 'number', integer: true, minimum: 0 },
        },
        required: ['windowDays', 'policies', 'sends', 'bounces', 'unsubscribes'],
      },
    },
  },
  states: {
    new: {},
    engaged: {},
    qualified: {},
    suppressed: { final: true },
    closed: { final: true },
  },
  events: {
    created: { when: 'enters new' },
    engaged: { when: 'enters engaged' },
    qualified: { when: 'enters qualified' },
    suppressed: { when: 'enters suppressed' },
    changed: {},
  },
})

export const OUTBOUND_CONTRACTS: Record<string, ContractDefinition> = {
  'target-account@1': targetAccountContract,
  'lead@2': leadV2Contract,
}
