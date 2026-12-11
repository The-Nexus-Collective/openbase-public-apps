import { useCrm, legalBasisKey, stateKey, toMajor } from '../lib'
import type { Key } from '../../shared/strings'
import type { LegalBasis } from '../../shared/constants'

// Fields OpenCRM derives for itself: never shown in a record's history.
const HIDDEN = ['nameKey', 'linkedinKey', 'locked', 'readerApps', 'activitiesPendingForget']

const FIELD_KEYS: Record<string, Key> = {
  name: 'name',
  title: 'dealTitle',
  primaryDomain: 'domain',
  website: 'website',
  industry: 'industry',
  sizeRange: 'sizeRange',
  country: 'country',
  address: 'address',
  owner: 'owner',
  customerNumber: 'customerNumber',
  state: 'lifecycle',
  mergedInto: 'mergedInto',
  primaryEmail: 'email',
  primaryPhone: 'phone',
  linkedinUrl: 'linkedin',
  organization: 'organization',
  person: 'person',
  source: 'source',
  legalBasis: 'legalBasis',
  objectedEmailAt: 'objectedEmailAt',
  objectedPhoneAt: 'objectedPhoneAt',
  objectedPostAt: 'objectedPostAt',
  privatePhone: 'privatePhone',
  birthday: 'birthday',
  erasedAt: 'erasedAt',
  pipeline: 'pipeline',
  stage: 'stage',
  amount: 'amount',
  currency: 'currency',
  closeDate: 'closeDate',
  lostReason: 'lostReason',
}

const TRANSITION_KEYS: Record<string, Key> = {
  becomeCustomer: 'transition.becomeCustomer',
  revertToProspect: 'transition.revertToProspect',
  markFormer: 'transition.markFormer',
  reopenProspect: 'transition.reopenProspect',
  merge: 'transition.merge',
  erase: 'transition.erase',
  win: 'transition.win',
  lose: 'transition.lose',
  reopen: 'transition.reopen',
}

/** Labels and values of a record's history in the viewer's language. */
export function useAuditLabels(_collection: 'organizations' | 'people' | 'deals', options: { currency?: string | null; stageName?: (key: string) => string } = {}) {
  const { t, number, dateTime } = useCrm()
  const labels = {
    fields: Object.fromEntries(Object.entries(FIELD_KEYS).map(([field, key]) => [field, t(key)])),
    transitions: Object.fromEntries(Object.entries(TRANSITION_KEYS).map(([name, key]) => [name, t(key)])),
  }
  const formatValue = (field: string, value: unknown): string | undefined => {
    if (field === 'state' && typeof value === 'string') return t(stateKey(value))
    if (field === 'legalBasis' && typeof value === 'string') return t(legalBasisKey(value as LegalBasis))
    if (field === 'stage' && typeof value === 'string' && options.stageName) return options.stageName(value)
    if (field === 'amount' && typeof value === 'number') return number(toMajor(value, options.currency ?? 'EUR'))
    if ((field === 'objectedEmailAt' || field === 'objectedPhoneAt' || field === 'objectedPostAt' || field === 'erasedAt') && typeof value === 'string') return dateTime(value)
    return undefined
  }
  return { labels, formatValue, hide: HIDDEN }
}
