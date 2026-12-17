import { defineContract, type ContractDefinition, type ContractValueSchema } from '@openbase/app-sdk'

// Exact copy of OpenCRM's contracts from essentials/crm/contract.ts (ADR 0095).
// Never diverge from essentials/crm/contract.ts.

export const CRM_FORMS_OF_ADDRESS = ['formal', 'informal'] as const
export type CrmFormOfAddress = (typeof CRM_FORMS_OF_ADDRESS)[number]

export const CRM_PERSON_KINDS = ['private', 'business'] as const
export type CrmPersonKind = (typeof CRM_PERSON_KINDS)[number]

export const CRM_LEGAL_BASES = [
  'contract',
  'legitimate_interest_customer',
  'legitimate_interest_prospect',
  'consent',
  'other',
] as const

export const CRM_CONSENT_CHANNELS = ['email', 'phone', 'post'] as const
export type CrmConsentChannel = (typeof CRM_CONSENT_CHANNELS)[number]

export const CRM_OBJECTION_CHANNELS = ['all', 'email', 'phone', 'post'] as const

export const CRM_MAY_CONTACT_REASONS = [
  'objected',
  'no_basis',
  'consent_missing',
  'allowed',
  'unknown_person',
] as const
export type CrmMayContactReason = (typeof CRM_MAY_CONTACT_REASONS)[number]

export const CRM_DEAL_STATES = ['open', 'won', 'lost'] as const
export const CRM_STAGE_KINDS = ['open', 'won', 'lost'] as const
export type CrmStageKind = (typeof CRM_STAGE_KINDS)[number]

export const CRM_ACTIVITY_KINDS = ['note', 'email', 'call', 'meeting', 'signature', 'touch', 'task', 'other'] as const
export type CrmActivityKind = (typeof CRM_ACTIVITY_KINDS)[number]

export const CRM_ACTIVITY_DIRECTIONS = ['inbound', 'outbound', 'internal'] as const
export type CrmActivityDirection = (typeof CRM_ACTIVITY_DIRECTIONS)[number]

const date = { type: 'string', format: 'date' } as const
const datetime = { type: 'string', format: 'date-time' } as const
const uuid = { type: 'string', format: 'uuid' } as const
const uri = { type: 'string', format: 'uri', maxLength: 500 } as const
const text = (maxLength: number) => ({ type: 'string', maxLength }) as const
const labelsObject: ContractValueSchema = {
  type: 'object',
  properties: {
    en: text(120),
    de: text(120),
    pl: text(120),
    nb: text(120),
  },
  required: ['en', 'de', 'pl', 'nb'],
}

export const organizationContract: ContractDefinition = defineContract({
  label: {
    en: 'organizations',
    de: 'Organisationen',
    pl: 'organizacje',
    nb: 'organisasjoner',
  },
  fields: {
    name: { type: 'string', required: true },
    domain: { type: 'string' },
    website: { type: 'url' },
    industry: { type: 'string' },
    sizeRange: { type: 'string' },
    country: { type: 'string' },
    address: { type: 'text' },
    phone: { type: 'string' },
    parent: { type: 'ref' },
    externalIds: { type: 'list' },
    owner: { type: 'person' },
    customerNumber: { type: 'string' },
    mergedInto: { type: 'ref' },
  },
  actions: {
    upsert: {
      description:
        'Creates an organization or fills empty, non-locked fields on an existing organization matched by normalized external IDs first, then normalized domain. Refuses with conflict when supplied identifiers point to two different organizations, and refuses parent cycles.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 200 },
          domain: text(253),
          domains: { type: 'array', maxItems: 20, items: text(253) },
          externalIds: { type: 'array', maxItems: 20, items: text(241) },
          website: uri,
          industry: text(120),
          sizeRange: text(60),
          country: text(10),
          address: text(1_000),
          phone: text(40),
          parent: { type: 'string', ref: 'organization@1' },
          owner: uuid,
        },
        required: ['name'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'organization@1' },
          created: { type: 'boolean' },
        },
        required: ['id', 'created'],
      },
    },
    match: {
      description:
        'Finds an existing organization by normalized external ID first, then any of its normalized domains (including secondary domains) or exact name, resolving merges to the survivor. Answers only with organizations the caller may read.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          externalId: text(241),
          domain: text(253),
          domains: { type: 'array', maxItems: 20, items: text(253) },
          name: text(200),
        },
      },
      output: {
        type: 'object',
        properties: {
          id: { type: ['string', 'null'], ref: 'organization@1' },
          matchedBy: { type: ['string', 'null'], enum: ['externalId', 'domain', 'name'] },
        },
        required: ['id', 'matchedBy'],
      },
      rules: [{ rule: 'atLeastOne', fields: ['externalId', 'domain', 'domains', 'name'] }],
    },
  },
  states: {
    prospect: {},
    customer: {},
    former: {},
    merged: { final: true },
  },
  events: {
    changed: {},
    customer: { when: 'enters customer' },
    former: { when: 'enters former' },
    merged: { when: 'enters merged' },
  },
})

export const personContract: ContractDefinition = defineContract({
  label: {
    en: 'people',
    de: 'Personen',
    pl: 'osoby',
    nb: 'personer',
  },
  fields: {
    name: { type: 'string', required: true },
    givenName: { type: 'string' },
    familyName: { type: 'string' },
    salutation: { type: 'string' },
    formOfAddress: { type: 'enum', values: [...CRM_FORMS_OF_ADDRESS] },
    language: { type: 'string' },
    kind: { type: 'enum', values: [...CRM_PERSON_KINDS] },
    email: { type: 'string' },
    phone: { type: 'string' },
    address: { type: 'text' },
    linkedinUrl: { type: 'url' },
    externalIds: { type: 'list' },
    owner: { type: 'person' },
    organization: { type: 'ref', ref: 'organization@1' },
    customerNumber: { type: 'string' },
    objectedEmailAt: { type: 'datetime' },
    objectedPhoneAt: { type: 'datetime' },
    objectedPostAt: { type: 'datetime' },
    mergedInto: { type: 'ref' },
  },
  actions: {
    upsert: {
      description:
        'Creates a person (private or business; name or givenName/familyName required) or fills empty, non-locked fields on an existing person matched by explicit person first, then normalized external IDs, then unambiguous normalized email, phone or LinkedIn key (disambiguated by normalized name). Refuses with conflict (details.reason = "ambiguous", details.candidates) when multiple live people match.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          person: { type: 'string', ref: 'person@1' },
          name: { type: 'string', minLength: 1, maxLength: 200 },
          givenName: text(100),
          familyName: text(100),
          salutation: text(60),
          formOfAddress: { type: 'string', enum: [...CRM_FORMS_OF_ADDRESS] },
          language: text(35),
          kind: { type: 'string', enum: [...CRM_PERSON_KINDS] },
          email: text(320),
          emails: { type: 'array', maxItems: 20, items: text(320) },
          externalIds: { type: 'array', maxItems: 20, items: text(241) },
          phone: text(40),
          address: text(1_000),
          linkedinUrl: uri,
          organization: { type: 'string', ref: 'organization@1' },
          owner: uuid,
        },
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'person@1' },
          created: { type: 'boolean' },
        },
        required: ['id', 'created'],
      },
      rules: [{ rule: 'atLeastOne', fields: ['name', 'givenName', 'familyName'] }],
    },
    match: {
      description:
        'Finds an existing person by normalized external ID first, then unambiguous normalized email, phone, LinkedIn URL or exact name (disambiguating shared emails or phones by normalized name), resolving merges to the survivor. When ambiguous, returns id: null, matchedBy: null and up to 10 readable candidates. Answers only with people the caller may read.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          externalId: text(241),
          email: text(320),
          emails: { type: 'array', maxItems: 20, items: text(320) },
          phone: text(40),
          linkedinUrl: uri,
          name: text(200),
        },
      },
      output: {
        type: 'object',
        properties: {
          id: { type: ['string', 'null'], ref: 'person@1' },
          matchedBy: { type: ['string', 'null'], enum: ['externalId', 'email', 'phone', 'linkedinUrl', 'name'] },
          candidates: { type: 'array', maxItems: 10, items: { type: 'string', ref: 'person@1' } },
        },
        required: ['id', 'matchedBy'],
      },
      rules: [{ rule: 'atLeastOne', fields: ['externalId', 'email', 'emails', 'phone', 'linkedinUrl', 'name'] }],
    },
    object: {
      description:
        'Records a direct marketing objection on one or all channels (email, phone, post) with source text, setting objection timestamps once without moving earlier timestamps and logging an activity. When given only an email address, applies the objection to every live person holding that address and returns all affected people.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          person: { type: 'string', ref: 'person@1' },
          email: text(320),
          channel: { type: 'string', enum: [...CRM_OBJECTION_CHANNELS] },
          source: { type: 'string', minLength: 1, maxLength: 1_000 },
        },
        required: ['channel', 'source'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'person@1' },
          objectedEmailAt: { type: ['string', 'null'], format: 'date-time' },
          objectedPhoneAt: { type: ['string', 'null'], format: 'date-time' },
          objectedPostAt: { type: ['string', 'null'], format: 'date-time' },
          people: { type: 'array', maxItems: 100, items: { type: 'string', ref: 'person@1' } },
        },
        required: ['id', 'objectedEmailAt', 'objectedPhoneAt', 'objectedPostAt'],
      },
      rules: [{ rule: 'exactlyOne', fields: ['person', 'email'] }],
    },
    mayContact: {
      description:
        'Answers whether direct marketing is allowed for a person (by ref or email) on email, phone or post, considering objections, private customer status (kind === "private"), legal basis and active consents (UWG § 7 / § 7(3)). When checked by email across shared holders, returns allowed: false if any holder objected or is disallowed. Answers only for people the caller may read.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          person: { type: 'string', ref: 'person@1' },
          email: text(320),
          channel: { type: 'string', enum: [...CRM_CONSENT_CHANNELS] },
        },
        required: ['channel'],
      },
      output: {
        type: 'object',
        properties: {
          allowed: { type: 'boolean' },
          basis: { type: ['string', 'null'], enum: [...CRM_LEGAL_BASES] },
          consumer: { type: 'boolean' },
          reason: { type: 'string', enum: [...CRM_MAY_CONTACT_REASONS] },
        },
        required: ['allowed', 'basis', 'consumer', 'reason'],
      },
      rules: [{ rule: 'exactlyOne', fields: ['person', 'email'] }],
    },
  },
  states: {
    prospect: {},
    customer: {},
    former: {},
    merged: {},
    erased: { final: true, erasure: true },
  },
  events: {
    changed: {},
    customer: { when: 'enters customer' },
    former: { when: 'enters former' },
    merged: { when: 'enters merged' },
    erased: { when: 'enters erased' },
  },
})

export const affiliationContract: ContractDefinition = defineContract({
  label: {
    en: 'affiliations',
    de: 'Rollen',
    pl: 'powiązania',
    nb: 'tilknytninger',
  },
  fields: {
    person: { type: 'ref', ref: 'person@1', required: true },
    organization: { type: 'ref', ref: 'organization@1', required: true },
    title: { type: 'string' },
    primary: { type: 'boolean' },
    validFrom: { type: 'date' },
    validTo: { type: 'date' },
  },
  actions: {
    link: {
      description:
        'Links a person to an organization with an optional title, primary flag and validity dates, updating the person’s derived current organization. A job change ends an earlier role and links the new one without losing history.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          person: { type: 'string', ref: 'person@1' },
          organization: { type: 'string', ref: 'organization@1' },
          title: text(200),
          primary: { type: 'boolean' },
          validFrom: date,
          validTo: date,
        },
        required: ['person', 'organization'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'affiliation@1' },
          created: { type: 'boolean' },
        },
        required: ['id', 'created'],
      },
      rules: [{ rule: 'notBefore', field: 'validTo', other: 'validFrom' }],
    },
  },
  events: {
    changed: {},
  },
})

const historyEntrySchema: ContractValueSchema = {
  type: 'object',
  properties: {
    validFrom: date,
    validTo: { type: ['string', 'null'], format: 'date' },
    pipeline: text(60),
    stage: text(60),
    owner: { type: ['string', 'null'], format: 'uuid' },
    amount: { type: ['number', 'null'], minimum: 0, integer: true },
    currency: { type: ['string', 'null'], minLength: 3, maxLength: 3 },
  },
  required: ['validFrom', 'validTo', 'pipeline', 'stage', 'owner', 'amount', 'currency'],
}

export const crmDealContract: ContractDefinition = defineContract({
  label: {
    en: 'deals',
    de: 'Deals',
    pl: 'szanse sprzedaży',
    nb: 'avtaler',
  },
  fields: {
    title: { type: 'string', required: true },
    organization: { type: 'ref', ref: 'organization@1' },
    person: { type: 'ref', ref: 'person@1' },
    pipeline: { type: 'string', required: true },
    stage: { type: 'string', required: true },
    amount: { type: 'number' },
    currency: { type: 'string' },
    closeDate: { type: 'date' },
    owner: { type: 'person' },
    lostReason: { type: 'string' },
  },
  actions: {
    open: {
      description:
        'Opens a new deal linked to an organization and/or a person (at least one required), in a workspace pipeline and stage (defaults to the workspace’s default pipeline and its first open stage). Amount is in minor units and requires its 3-letter ISO currency (both or neither).',
      apps: true,
      input: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200 },
          organization: { type: 'string', ref: 'organization@1' },
          person: { type: 'string', ref: 'person@1' },
          pipeline: text(60),
          stage: text(60),
          amount: { type: 'number', minimum: 0, integer: true },
          currency: { type: 'string', minLength: 3, maxLength: 3 },
          closeDate: date,
          owner: uuid,
        },
        required: ['title'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'deal@2' },
          pipeline: text(60),
          stage: text(60),
        },
        required: ['id', 'pipeline', 'stage'],
      },
      rules: [{ rule: 'atLeastOne', fields: ['organization', 'person'] }],
    },
    move: {
      description:
        'Moves a deal to another stage (optionally across pipelines), validating pipeline and stage together, writing dated history, moving won/lost deals via the stage kind (lost requires lostReason), and allowing won or lost deals to be reopened.',
      apps: true,
      target: 'deal',
      input: {
        type: 'object',
        properties: {
          deal: { type: 'string', ref: 'deal@2' },
          pipeline: text(60),
          stage: { type: 'string', minLength: 1, maxLength: 60 },
          lostReason: text(500),
          amount: { type: 'number', minimum: 0, integer: true },
          currency: { type: 'string', minLength: 3, maxLength: 3 },
          owner: uuid,
          closeDate: date,
        },
        required: ['deal', 'stage'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'deal@2' },
          pipeline: text(60),
          stage: text(60),
          state: { type: 'string', enum: [...CRM_DEAL_STATES] },
        },
        required: ['id', 'pipeline', 'stage', 'state'],
      },
    },
    history: {
      description:
        'Returns dated history entries for a deal’s stage, owner, amount and currency changes, and optionally the snapshot valid on a specific date `on` so the assistant can answer what a deal or pipeline was worth on a past day. Answers only for deals the caller may read.',
      apps: true,
      target: 'deal',
      input: {
        type: 'object',
        properties: {
          deal: { type: 'string', ref: 'deal@2' },
          on: date,
        },
        required: ['deal'],
      },
      output: {
        type: 'object',
        properties: {
          deal: { type: 'string', ref: 'deal@2' },
          entries: { type: 'array', maxItems: 500, items: historyEntrySchema },
          asOf: historyEntrySchema,
        },
        required: ['deal', 'entries'],
      },
    },
    pipelines: {
      description:
        'Lists the workspace’s deal pipelines and their ordered stages with probabilities, kinds (open, won, lost) and localized labels in en, de, pl and nb. Seeds the default pipeline on first use.',
      apps: true,
      input: {
        type: 'object',
        properties: {},
      },
      output: {
        type: 'object',
        properties: {
          pipelines: {
            type: 'array',
            maxItems: 50,
            items: {
              type: 'object',
              properties: {
                key: text(60),
                isDefault: { type: 'boolean' },
                labels: labelsObject,
              },
              required: ['key', 'isDefault', 'labels'],
            },
          },
          stages: {
            type: 'array',
            maxItems: 500,
            items: {
              type: 'object',
              properties: {
                pipeline: text(60),
                key: text(60),
                order: { type: 'number', minimum: 0, integer: true },
                probability: { type: 'number', minimum: 0, maximum: 100 },
                kind: { type: 'string', enum: [...CRM_STAGE_KINDS] },
                labels: labelsObject,
              },
              required: ['pipeline', 'key', 'order', 'probability', 'kind', 'labels'],
            },
          },
        },
        required: ['pipelines', 'stages'],
      },
    },
  },
  states: {
    open: {},
    won: {},
    lost: {},
  },
  events: {
    changed: {},
    won: { when: 'enters won' },
    lost: { when: 'enters lost' },
  },
})

export const activityContract: ContractDefinition = defineContract({
  label: {
    en: 'activities',
    de: 'Aktivitäten',
    pl: 'aktywności',
    nb: 'aktiviteter',
  },
  fields: {
    kind: { type: 'enum', values: [...CRM_ACTIVITY_KINDS], required: true },
    title: { type: 'string', required: true },
    summary: { type: 'text' },
    direction: { type: 'enum', values: [...CRM_ACTIVITY_DIRECTIONS] },
    occurredAt: { type: 'datetime', required: true },
    person: { type: 'ref', ref: 'person@1' },
    organization: { type: 'ref', ref: 'organization@1' },
    deal: { type: 'ref', ref: 'deal@2' },
    sourceApp: { type: 'string' },
    sourceUrl: { type: 'url' },
    externalId: { type: 'string' },
    author: { type: 'person' },
  },
  actions: {
    record: {
      description:
        'Appends an entry to the shared CRM activity timeline about one or more of a person, organization or deal. Idempotent on source app and externalId, so retries write a single entry. Optional author names a workspace member and defaults to the calling person when not recorded by an app. Any entry about a person must name that person so erasure finds it.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...CRM_ACTIVITY_KINDS] },
          title: { type: 'string', minLength: 1, maxLength: 200 },
          summary: text(4_000),
          direction: { type: 'string', enum: [...CRM_ACTIVITY_DIRECTIONS] },
          occurredAt: datetime,
          person: { type: 'string', ref: 'person@1' },
          organization: { type: 'string', ref: 'organization@1' },
          deal: { type: 'string', ref: 'deal@2' },
          sourceUrl: uri,
          externalId: text(200),
          author: uuid,
        },
        required: ['kind', 'title'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'activity@1' },
          created: { type: 'boolean' },
        },
        required: ['id', 'created'],
      },
      rules: [{ rule: 'atLeastOne', fields: ['person', 'organization', 'deal'] }],
    },
  },
  events: {
    changed: {},
  },
})

const pipelineContract = defineContract({
  label: { en: 'deal pipelines', de: 'Vertriebspipelines', nb: 'Salgspipeliner', pl: 'Lejki sprzedaży' },
  fields: { key: { type: 'string', required: true }, name: { type: 'string', required: true } },
  actions: {
    ensurePipeline: {
      description: 'Create a named pipeline and its stages if absent. Requires a CRM administrator. Does not replace or rename anything.',
      input: {
        type: 'object',
        properties: {
          key: text(60), labels: labelsObject,
          stages: { type: 'array', maxItems: 20, items: {
            type: 'object', properties: {
              key: text(60), labels: labelsObject, kind: { type: 'string', enum: [...CRM_STAGE_KINDS] },
            }, required: ['key', 'labels', 'kind'],
          } },
        }, required: ['key', 'labels', 'stages'],
      },
      output: { type: 'object', properties: { key: text(60) }, required: ['key'] },
    },
    followUp: {
      description: 'Assigns the signed-in CRM editor a follow-up task on this deal.',
      input: { type: 'object', properties: {
        deal: { type: 'string', ref: 'deal@2' }, title: text(200), dueDate: date,
      }, required: ['deal', 'title', 'dueDate'] },
      output: { type: 'object', properties: { created: { type: 'boolean' } }, required: ['created'] },
    },
  },
})

export const CRM_CONTRACTS: Record<string, ContractDefinition> = {
  'organization@1': organizationContract,
  'person@1': personContract,
  'affiliation@1': affiliationContract,
  'deal@2': crmDealContract,
  'crm-pipeline@1': pipelineContract,
  'activity@1': activityContract,
}
