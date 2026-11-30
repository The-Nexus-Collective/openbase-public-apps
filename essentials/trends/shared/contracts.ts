import { defineContract } from '@openbase/app-sdk'

export const CONTACT_BASES = ['opt_out', 'legitimate_interest', 'consent_required'] as const
export const MESSAGE_CHANNELS = ['email', 'linkedin', 'social', 'ads', 'creator', 'web', 'call'] as const
export const OUTCOME_KINDS = ['sent', 'replied', 'positive_reply', 'meeting_booked', 'bounced', 'unsubscribed', 'won'] as const
export const ACCOUNT_TIERS = ['tier_1', 'tier_2', 'tier_3'] as const
export const BUYING_ROLES = ['champion', 'decision_maker', 'technical', 'procurement', 'influencer', 'unknown'] as const
export const STAGE_TYPES = ['open', 'ongoing', 'on_hold', 'won', 'lost'] as const
export const LEAD_BASES = ['opt_out', 'legitimate_interest', 'consent', 'inbound', 'customer'] as const
export const SUPPRESSION_STATES = ['active', 'suppressed'] as const
export const AD_NETWORKS = ['google', 'linkedin', 'meta', 'tiktok'] as const

export const marketContract = defineContract({
  label: {
    en: 'markets',
    de: 'Märkte',
    pl: 'rynki',
    nb: 'markeder',
  },
  fields: {
    name: { type: 'string', required: true },
    code: { type: 'string', required: true },
    product: { type: 'string' },
    language: { type: 'string', required: true },
    timeZone: { type: 'string' },
    currency: { type: 'string' },
    domain: { type: 'string' },
    parent: { type: 'ref' },
    contactBasis: { type: 'enum', required: true, values: [...CONTACT_BASES] },
    postalAddress: { type: 'text' },
    icpSummary: { type: 'text' },
    slaMinutes: { type: 'number' },
    productUrl: { type: 'url' },
    productProfile: { type: 'text' },
    productProfileUpdatedAt: { type: 'datetime' },
    activeFacts: { type: 'text' },
    activeLessons: { type: 'text' },
  },
  actions: {
    getBriefing: {
      description:
        'Returns what a writer needs for a market: the product profile researched from the product website (claims only from its pages, gaps marked), the active confirmed facts and the active lessons, also as ready text blocks. A missing or old profile is researched in the background unless `ensureProfile` is false; `productProfileStatus` then says `researching`.',
      optional: true,
      apps: true,
      target: 'market',
      input: {
        type: 'object',
        properties: {
          market: { type: 'string', ref: 'market@1' },
          ensureProfile: { type: 'boolean' },
        },
        required: ['market'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'market@1' },
          code: { type: 'string', maxLength: 24 },
          name: { type: 'string', maxLength: 160 },
          language: { type: 'string', maxLength: 16 },
          icpSummary: { type: ['string', 'null'], maxLength: 2_000 },
          productName: { type: ['string', 'null'], maxLength: 160 },
          productUrl: { type: ['string', 'null'], maxLength: 500 },
          productProfileStatus: { type: 'string', enum: ['missing', 'researching', 'ready', 'failed'] },
          productProfile: { type: ['string', 'null'], maxLength: 16_000 },
          productProfileUpdatedAt: { type: ['string', 'null'], maxLength: 64 },
          productProfileGaps: { type: ['string', 'null'], maxLength: 2_000 },
          facts: {
            type: 'array',
            maxItems: 100,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', maxLength: 100 },
                question: { type: 'string', maxLength: 500 },
                answer: { type: 'string', maxLength: 2_000 },
                source: { type: 'string', maxLength: 40 },
              },
              required: ['id', 'question', 'answer', 'source'],
            },
          },
          lessons: {
            type: 'array',
            maxItems: 100,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', maxLength: 100 },
                number: { type: 'number', integer: true, minimum: 1 },
                text: { type: 'string', maxLength: 500 },
                appliesTo: { type: ['string', 'null'], maxLength: 200 },
                kind: { type: 'string', maxLength: 40 },
              },
              required: ['id', 'number', 'text', 'kind'],
            },
          },
          factsBlock: { type: ['string', 'null'], maxLength: 8_000 },
          lessonsBlock: { type: ['string', 'null'], maxLength: 8_000 },
        },
        required: ['id', 'code', 'name', 'language', 'productProfileStatus', 'facts', 'lessons'],
      },
    },
  },
  states: {
    active: {},
    paused: {},
  },
  events: {
    paused: { when: 'enters paused' },
    resumed: { when: 'enters active' },
    changed: {},
  },
})

export const messageContract = defineContract({
  label: {
    en: 'messaging angles',
    de: 'Botschaften',
    pl: 'przekazy',
    nb: 'budskap',
  },
  fields: {
    market: { type: 'ref', ref: 'market@1', required: true },
    name: { type: 'string', required: true },
    hypothesis: { type: 'text', required: true },
    icp: { type: 'text' },
    claims: { type: 'text' },
    objections: { type: 'text' },
    avoidPhrases: { type: 'text' },
  },
  actions: {
    recordOutcome: {
      description: 'Appends one channel outcome against a messaging angle so reply, meeting and win rates are derived from real touches.',
      apps: true,
      target: 'message',
      input: {
        type: 'object',
        properties: {
          message: { type: 'string', ref: 'message@1' },
          channel: { type: 'string', enum: [...MESSAGE_CHANNELS] },
          kind: { type: 'string', enum: [...OUTCOME_KINDS] },
          note: { type: 'string', maxLength: 500 },
        },
        required: ['message', 'channel', 'kind'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'message@1' },
          outcomeId: { type: 'string', minLength: 1, maxLength: 100 },
        },
        required: ['id', 'outcomeId'],
      },
    },
  },
  states: {
    draft: {},
    testing: {},
    scaling: {},
    stopped: { final: true },
  },
  events: {
    testing: { when: 'enters testing' },
    scaling: { when: 'enters scaling' },
    stopped: { when: 'enters stopped' },
    changed: {},
  },
})

export const accountContract = defineContract({
  label: {
    en: 'accounts',
    de: 'Unternehmen',
    pl: 'konta',
    nb: 'kontoer',
  },
  fields: {
    name: { type: 'string', required: true },
    domain: { type: 'string', required: true },
    website: { type: 'url' },
    market: { type: 'ref', ref: 'market@1' },
    owner: { type: 'person' },
    tier: { type: 'enum', values: [...ACCOUNT_TIERS] },
    industry: { type: 'string' },
    employeeRange: { type: 'string' },
    country: { type: 'string' },
    intentScore: { type: 'number' },
    summary: { type: 'text' },
  },
  actions: {
    upsert: {
      description: 'Finds an account by normalized domain or creates it when none exists yet.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 200 },
          domain: { type: 'string', minLength: 3, maxLength: 253 },
          website: { type: 'string', format: 'uri', maxLength: 500 },
          market: { type: 'string', ref: 'market@1' },
          tier: { type: 'string', enum: [...ACCOUNT_TIERS] },
          industry: { type: 'string', maxLength: 120 },
          employeeRange: { type: 'string', maxLength: 60 },
          country: { type: 'string', maxLength: 10 },
          summary: { type: 'string', maxLength: 2_000 },
        },
        required: ['name', 'domain'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'account@1' },
          created: { type: 'boolean' },
        },
        required: ['id', 'created'],
      },
    },
    signal: {
      description: 'Appends a buying or product signal to an account journal and recalculates its intent score.',
      apps: true,
      target: 'account',
      input: {
        type: 'object',
        properties: {
          account: { type: 'string', ref: 'account@1' },
          kind: { type: 'string', minLength: 1, maxLength: 80 },
          source: { type: 'string', minLength: 1, maxLength: 80 },
          weight: { type: 'number', minimum: -100, maximum: 100 },
          summary: { type: 'string', minLength: 1, maxLength: 1_000 },
          sourceUrl: { type: 'string', format: 'uri', maxLength: 500 },
        },
        required: ['account', 'kind', 'source', 'summary'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'account@1' },
          intentScore: { type: 'number' },
        },
        required: ['id', 'intentScore'],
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

export const leadContract = defineContract({
  label: {
    en: 'leads',
    de: 'Leads',
    pl: 'leady',
    nb: 'leads',
  },
  fields: {
    email: { type: 'string', required: true },
    name: { type: 'string', required: true },
    account: { type: 'ref', ref: 'account@1' },
    market: { type: 'ref', ref: 'market@1' },
    owner: { type: 'person' },
    jobTitle: { type: 'string' },
    role: { type: 'enum', values: [...BUYING_ROLES] },
    linkedinUrl: { type: 'url' },
    stageType: { type: 'enum', values: [...STAGE_TYPES] },
    score: { type: 'number' },
    scoreReasons: { type: 'text' },
    responseDue: { type: 'datetime' },
    basis: { type: 'enum', values: [...LEAD_BASES] },
    suppressionState: { type: 'enum', values: [...SUPPRESSION_STATES] },
    clickId: { type: 'string' },
    clickNetwork: { type: 'string' },
  },
  actions: {
    ingest: {
      description: 'Normalizes email and company domain, enforces global suppressions and creates or updates the lead.',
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
        },
        required: ['email', 'name'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'lead@1' },
          account: { type: ['string', 'null'] },
          suppressed: { type: 'boolean' },
        },
        required: ['id', 'suppressed'],
      },
    },
    touch: {
      description: 'Appends an outbound or inbound interaction to the lead journal and recalculates score and stage.',
      apps: true,
      target: 'lead',
      input: {
        type: 'object',
        properties: {
          lead: { type: 'string', ref: 'lead@1' },
          channel: { type: 'string', enum: [...MESSAGE_CHANNELS] },
          direction: { type: 'string', enum: ['outbound', 'inbound'] },
          kind: { type: 'string', enum: ['sent', 'replied', 'positive_reply', 'ooo', 'bounced', 'unsubscribed', 'meeting_booked', 'note'] },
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
          id: { type: 'string', ref: 'lead@1' },
          touchId: { type: 'string', minLength: 1, maxLength: 100 },
          suppressed: { type: 'boolean' },
        },
        required: ['id', 'touchId', 'suppressed'],
      },
    },
    propose: {
      description: 'Submits a proposed next action into the unified approval queue and returns whether policy approved it immediately, queued it or blocked it.',
      apps: true,
      target: 'lead',
      input: {
        type: 'object',
        properties: {
          lead: { type: 'string', ref: 'lead@1' },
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
          id: { type: 'string', ref: 'lead@1' },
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

export const dealContract = defineContract({
  label: {
    en: 'deals',
    de: 'Deals',
    pl: 'szanse',
    nb: 'avtaler',
  },
  fields: {
    title: { type: 'string', required: true },
    account: { type: 'ref', ref: 'account@1', required: true },
    market: { type: 'ref', ref: 'market@1' },
    owner: { type: 'person' },
    amount: { type: 'number' },
    currency: { type: 'string' },
    stageType: { type: 'enum', values: [...STAGE_TYPES] },
    closeDate: { type: 'date' },
    lostReason: { type: 'string' },
  },
  actions: {
    open: {
      description: 'Opens a deal on a qualified account.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200 },
          account: { type: 'string', ref: 'account@1' },
          market: { type: 'string', ref: 'market@1' },
          amount: { type: 'number', minimum: 0 },
          currency: { type: 'string', minLength: 3, maxLength: 3 },
          closeDate: { type: 'string', format: 'date' },
        },
        required: ['title', 'account'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'deal@1' },
        },
        required: ['id'],
      },
    },
  },
  states: {
    open: {},
    won: { final: true },
    lost: { final: true },
  },
  events: {
    opened: { when: 'enters open' },
    won: { when: 'enters won' },
    lost: { when: 'enters lost' },
    changed: {},
  },
})

export const pageContract = defineContract({
  label: {
    en: 'published pages',
    de: 'veröffentlichte Seiten',
    pl: 'opublikowane strony',
    nb: 'publiserte sider',
  },
  fields: {
    market: { type: 'ref', ref: 'market@1' },
    path: { type: 'string', required: true },
    language: { type: 'string', required: true },
    title: { type: 'string', required: true },
    summary: { type: 'text' },
    message: { type: 'ref', ref: 'message@1' },
  },
  actions: {
    draft: {
      description: 'Creates or updates a structured SEO/GEO page draft for a URL path, market and messaging angle.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          path: { type: 'string', minLength: 1, maxLength: 200 },
          language: { type: 'string', minLength: 2, maxLength: 16 },
          title: { type: 'string', minLength: 2, maxLength: 200 },
          summary: { type: 'string', maxLength: 1_000 },
          body: { type: 'string', minLength: 10, maxLength: 40_000 },
          faqJson: { type: 'string', maxLength: 20_000 },
          market: { type: 'string', ref: 'market@1' },
          message: { type: 'string', ref: 'message@1' },
        },
        required: ['path', 'language', 'title', 'body'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'page@1' },
          path: { type: 'string' },
        },
        required: ['id', 'path'],
      },
    },
    publish: {
      description: 'Publishes a page so visitors, search crawlers and AI answer engines can read it.',
      apps: true,
      target: 'page',
      input: {
        type: 'object',
        properties: {
          page: { type: 'string', ref: 'page@1' },
        },
        required: ['page'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'page@1' },
          path: { type: 'string' },
        },
        required: ['id', 'path'],
      },
    },
  },
  states: {
    draft: {},
    published: {},
    archived: { final: true },
  },
  events: {
    published: { when: 'enters published' },
    changed: {},
  },
})
