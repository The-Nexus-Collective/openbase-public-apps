import { createTestClient, fakeHolder } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Room for every settle round (see settle); the platform's default is 60 s. */
export const TEST_MS = 300_000

/**
 * Runs the waiting trigger runs and those they cause. One settle stops after
 * the platform's 20 seconds; a reply check over eight messages takes longer
 * there (publish run of 2026-12-07), so it gets up to four rounds. Runs that
 * never end still fail.
 */
export async function settle(): Promise<void> {
  const client = createTestClient(app, { as: 'admin' })
  let open = 0
  for (let round = 0; round < 4; round++) {
    const res = await client.triggers.settle()
    if (res.settled) return
    open = res.open
  }
  throw new Error(`${open} trigger run(s) still open`)
}

export const DEFAULT_DEAL_PIPELINES = {
  pipelines: [
    {
      key: 'sales',
      isDefault: true,
      labels: { en: 'Sales', de: 'Vertrieb', pl: 'Sprzedaż', nb: 'Salg' },
    },
  ],
  stages: [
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
      key: 'won',
      order: 30,
      probability: 100,
      kind: 'won',
      labels: { en: 'Won', de: 'Gewonnen', pl: 'Wygrana', nb: 'Vunnet' },
    },
    {
      pipeline: 'sales',
      key: 'lost',
      order: 40,
      probability: 0,
      kind: 'lost',
      labels: { en: 'Lost', de: 'Verloren', pl: 'Przegrana', nb: 'Tapt' },
    },
  ],
}

type TestClient = ReturnType<typeof createTestClient>

export async function fakeDealV2(
  adm: TestClient,
  opts?: {
    dealId?: string
    pipeline?: string
    stage?: string
    records?: Record<string, unknown>[]
    omitOpen?: boolean
  },
) {
  const dealId = opts?.dealId ?? 'd2000000-0000-4000-8000-000000000001'
  const pipeline = opts?.pipeline ?? 'sales'
  const stage = opts?.stage ?? 'qualified'
  return fakeHolder(
    'deal@2',
    {
      records: opts?.records ?? [],
      answers: {
        pipelines: { result: DEFAULT_DEAL_PIPELINES },
        ...(opts?.omitOpen ? {} : { open: { result: { id: dealId, pipeline, stage } } }),
      },
    },
    adm,
  )
}

export type FakeOrgInput = {
  id?: string
  name: string
  domain?: string
  website?: string
  tier?: string
  country?: string
  summary?: string
  market?: string
  legacyAccount?: string
}

export async function fakeOrgAndTarget(adm: TestClient, items: FakeOrgInput[]) {
  const orgs = await fakeHolder(
    'organization@1',
    {
      records: items.map((item) => ({
        ...(item.id ? { id: item.id } : {}),
        name: item.name,
        ...(item.domain ? { domain: item.domain } : {}),
        ...(item.website ? { website: item.website } : {}),
        ...(item.country ? { country: item.country } : {}),
      })),
    },
    adm,
  )
  const targets = await fakeHolder(
    'target-account@1',
    {
      records: items.map((item, idx) => ({
        organization: orgs.refs[idx]!,
        ...(item.market ? { market: item.market } : {}),
        ...(item.tier ? { tier: item.tier } : {}),
        ...(item.summary ? { summary: item.summary } : {}),
        ...(item.legacyAccount ? { legacyAccount: item.legacyAccount } : {}),
        outboundStatus: 'prospect',
      })),
    },
    adm,
  )
  return { orgs, targets }
}

export type FakeLeadV2Input = {
  id?: string
  personId?: string
  email: string
  name?: string
  organization?: string
  targetAccount?: string
  market?: string
  owner?: string
  role?: string
  stage?: string
  stageType?: string
  legalBasis?: string
  suppression?: string
  message?: string
  legacyLead?: string
}

export async function fakePeopleAndLeads(
  adm: TestClient,
  items: FakeLeadV2Input[],
  answers: Record<string, { result: Record<string, unknown> }> = {},
) {
  const firstPersonId = items[0]?.personId ?? '99000000-0000-4000-8000-000000000001'
  const people = await fakeHolder(
    'person@1',
    {
      records: items.map((item, idx) => ({
        ...(item.personId ? { id: item.personId } : {}),
        name: item.name ?? `Contact ${idx + 1}`,
        email: item.email,
        ...(item.organization ? { organization: item.organization } : {}),
      })),
      answers: {
        match: { result: { id: null, matchedBy: null } },
        object: {
          result: {
            id: firstPersonId,
            objectedEmailAt: new Date().toISOString(),
            objectedPhoneAt: null,
            objectedPostAt: null,
          },
        },
      },
    },
    adm,
  )

  const leads = await fakeHolder(
    'lead@2',
    {
      records: items.map((item, idx) => ({
        ...(item.id ? { id: item.id } : {}),
        person: people.refs[idx]!,
        ...(item.organization ? { organization: item.organization } : {}),
        ...(item.targetAccount ? { targetAccount: item.targetAccount } : {}),
        email: item.email,
        ...(item.market ? { market: item.market } : {}),
        ...(item.owner ? { owner: item.owner } : {}),
        ...(item.role ? { role: item.role } : {}),
        stage: item.stage ?? 'new',
        ...(item.stageType ? { stageType: item.stageType } : {}),
        ...(item.legalBasis ? { legalBasis: item.legalBasis } : {}),
        ...(item.suppression ? { suppression: item.suppression } : {}),
        ...(item.message ? { message: item.message } : {}),
        ...(item.legacyLead ? { legacyLead: item.legacyLead } : {}),
      })),
      answers,
    },
    adm,
  )

  return { people, leads }
}
