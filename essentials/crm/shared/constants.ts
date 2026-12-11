export const ORGANIZATION_STATES = ['prospect', 'customer', 'former', 'merged'] as const
export type OrganizationState = (typeof ORGANIZATION_STATES)[number]

export const LIVE_ORGANIZATION_STATES = ['prospect', 'customer', 'former'] as const

export const PERSON_STATES = ['prospect', 'customer', 'former', 'merged', 'erased'] as const
export type PersonState = (typeof PERSON_STATES)[number]

export const LIVE_PERSON_STATES = ['prospect', 'customer', 'former'] as const

export function isLivePersonState(state: string | null | undefined): boolean {
  return state === 'prospect' || state === 'customer' || state === 'former'
}

export const FORMS_OF_ADDRESS = ['formal', 'informal'] as const
export type FormOfAddress = (typeof FORMS_OF_ADDRESS)[number]

export const PERSON_KINDS = ['private', 'business'] as const
export type PersonKind = (typeof PERSON_KINDS)[number]

export const CRM_CUSTOMER_MODES = ['private', 'business', 'both'] as const
export type CrmCustomerMode = (typeof CRM_CUSTOMER_MODES)[number]

export const CRM_DEAL_TERMS = ['inquiries', 'opportunities', 'deals'] as const
export type CrmDealTerm = (typeof CRM_DEAL_TERMS)[number]

export const DEFAULT_CRM_CUSTOMERS: CrmCustomerMode = 'both'
export const DEFAULT_CRM_INQUIRIES = false
export const DEFAULT_CRM_DEAL_TERM: CrmDealTerm = 'inquiries'
export const MAX_MATCH_CANDIDATES = 10

export const LEGAL_BASES = [
  'contract',
  'legitimate_interest_customer',
  'legitimate_interest_prospect',
  'consent',
  'other',
] as const
export type LegalBasis = (typeof LEGAL_BASES)[number]

export const CONSENT_CHANNELS = ['email', 'phone', 'post'] as const
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number]

export const OBJECTION_CHANNELS = ['all', 'email', 'phone', 'post'] as const
export type ObjectionChannel = (typeof OBJECTION_CHANNELS)[number]

export const MAY_CONTACT_REASONS = ['objected', 'no_basis', 'consent_missing', 'allowed', 'unknown_person'] as const
export type MayContactReason = (typeof MAY_CONTACT_REASONS)[number]

export const DEFAULT_CUSTOMER_NUMBER_START = 10_000
export const MAX_COUNTER_RETRIES = 10

export const DEAL_STATES = ['open', 'won', 'lost'] as const
export type DealState = (typeof DEAL_STATES)[number]

export const STAGE_KINDS = ['open', 'won', 'lost'] as const
export type StageKind = (typeof STAGE_KINDS)[number]

export const ACTIVITY_KINDS = ['note', 'email', 'call', 'meeting', 'signature', 'touch', 'task', 'other'] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

export const ACTIVITY_DIRECTIONS = ['inbound', 'outbound', 'internal'] as const
export type ActivityDirection = (typeof ACTIVITY_DIRECTIONS)[number]

export const VIEW_ENTITIES = ['organizations', 'people', 'deals', 'tasks'] as const
export type ViewEntity = (typeof VIEW_ENTITIES)[number]

export const CRM_LOCALES = ['en', 'de', 'pl', 'nb'] as const
export type CrmLocale = (typeof CRM_LOCALES)[number]

export type LocalizedLabels = Record<CrmLocale, string>

export const DEFAULT_PIPELINE_KEY = 'sales'

export const DEFAULT_PIPELINE_LABELS: LocalizedLabels = {
  en: 'Sales',
  de: 'Vertrieb',
  pl: 'Sprzedaż',
  nb: 'Salg',
}

export type DefaultStageSpec = {
  key: string
  sortOrder: number
  probability: number
  kind: StageKind
  labels: LocalizedLabels
}

export const DEFAULT_STAGES: readonly DefaultStageSpec[] = [
  {
    key: 'new',
    sortOrder: 10,
    probability: 10,
    kind: 'open',
    labels: { en: 'New', de: 'Neu', pl: 'Nowe', nb: 'Ny' },
  },
  {
    key: 'quoted',
    sortOrder: 20,
    probability: 50,
    kind: 'open',
    labels: { en: 'Quote sent', de: 'Angebot gesendet', pl: 'Oferta wysłana', nb: 'Tilbud sendt' },
  },
  {
    key: 'won',
    sortOrder: 30,
    probability: 100,
    kind: 'won',
    labels: { en: 'Won', de: 'Zugesagt', pl: 'Przyjęte', nb: 'Akseptert' },
  },
  {
    key: 'lost',
    sortOrder: 40,
    probability: 0,
    kind: 'lost',
    labels: { en: 'Lost', de: 'Abgesagt', pl: 'Odrzucone', nb: 'Avslått' },
  },
]

export const ORGANIZATION_LOCKABLE_FIELDS = ['website', 'industry', 'sizeRange', 'country', 'address', 'phone', 'parent', 'owner'] as const
export type OrganizationLockableField = (typeof ORGANIZATION_LOCKABLE_FIELDS)[number]

export const PERSON_LOCKABLE_FIELDS = [
  'givenName',
  'familyName',
  'salutation',
  'formOfAddress',
  'language',
  'primaryPhone',
  'address',
  'linkedinUrl',
  'owner',
] as const
export type PersonLockableField = (typeof PERSON_LOCKABLE_FIELDS)[number]

export const FORGET_ACTIVITY_BATCH = 50
export const MAX_IDENTITY_RETRIES = 5
export const MAX_MERGE_HOPS = 8
export const MAX_EXTERNAL_IDS = 20
export const MAX_PARENT_DEPTH = 20
