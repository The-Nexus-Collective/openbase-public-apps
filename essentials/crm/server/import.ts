import { defineImport, type ImportTarget, type WrittenRecord } from '@openbase/app-sdk/import'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  FORMS_OF_ADDRESS,
  LEGAL_BASES,
  MAX_MATCH_CANDIDATES,
  PERSON_KINDS,
  isLivePersonState,
  type FormOfAddress,
  type LegalBasis,
  type PersonKind,
} from '../shared/constants'
import { isDate } from '../shared/dates'
import {
  cleanText,
  derivePersonName,
  normalizeCurrency,
  normalizeCustomerNumber,
  normalizeDomain,
  normalizeEmail,
  normalizeExternalId,
  normalizeLanguage,
  normalizeLinkedinKey,
  normalizeNameKey,
  normalizePhone,
} from '../shared/normalize'
import { linkAffiliationCore } from './affiliations'
import { setRecordCustomerNumber } from './customer-numbers'
import { ensureDefaultPipeline, openDealCore, validateAmountCurrency } from './deals'
import { assertNoParentCycle, collectExternalIds, matchByContact, updatePersonCore, upsertOrganizationCore, upsertPersonCore, validateOptionalPhone, validateOptionalUrl } from './identity'
import {
  conflict,
  deleteAndPurge,
  invalid,
  listAll,
  requireAdmin,
  resolveMergedOrganization,
  resolveMergedPerson,
  type Collections,
  type Ctx,
} from './model'

type Target = ImportTarget<Collections>

const L = {
  organizations: { en: 'Organizations', de: 'Organisationen', pl: 'Organizacje', nb: 'Organisasjoner' },
  people: { en: 'People', de: 'Personen', pl: 'Osoby', nb: 'Personer' },
  deals: { en: 'Deals', de: 'Deals', pl: 'Szanse sprzedaży', nb: 'Avtaler' },
  name: { en: 'Name', de: 'Name', pl: 'Nazwa', nb: 'Navn' },
  givenName: { en: 'Given name', de: 'Vorname', pl: 'Imię', nb: 'Fornavn' },
  familyName: { en: 'Family name', de: 'Nachname', pl: 'Nazwisko', nb: 'Etternavn' },
  salutation: { en: 'Salutation', de: 'Anrede', pl: 'Zwrot grzecznościowy', nb: 'Tiltale' },
  formOfAddress: { en: 'Form of address', de: 'Anredeform', pl: 'Forma zwracania się', nb: 'Tiltaleform' },
  language: { en: 'Language', de: 'Sprache', pl: 'Język', nb: 'Språk' },
  kind: { en: 'Customer kind', de: 'Kundenart', pl: 'Typ klienta', nb: 'Kundetype' },
  externalIds: { en: 'External IDs', de: 'Externe IDs', pl: 'Zewnętrzne identyfikatory', nb: 'Eksterne ID-er' },
  parent: { en: 'Parent organization', de: 'Mutterorganisation', pl: 'Organizacja nadrzędna', nb: 'Mororganisasjon' },
  domain: { en: 'Domain', de: 'Domain', pl: 'Domena', nb: 'Domene' },
  website: { en: 'Website', de: 'Webseite', pl: 'Strona internetowa', nb: 'Nettsted' },
  industry: { en: 'Industry', de: 'Branche', pl: 'Branża', nb: 'Bransje' },
  sizeRange: { en: 'Size range', de: 'Unternehmensgröße', pl: 'Wielkość firmy', nb: 'Størrelse' },
  country: { en: 'Country', de: 'Land', pl: 'Kraj', nb: 'Land' },
  address: { en: 'Address', de: 'Adresse', pl: 'Adres', nb: 'Adresse' },
  email: { en: 'Email', de: 'E-Mail', pl: 'E-mail', nb: 'E-post' },
  phone: { en: 'Phone', de: 'Telefon', pl: 'Telefon', nb: 'Telefon' },
  linkedinUrl: { en: 'LinkedIn', de: 'LinkedIn', pl: 'LinkedIn', nb: 'LinkedIn' },
  organization: { en: 'Organization', de: 'Organisation', pl: 'Organizacja', nb: 'Organisasjon' },
  jobTitle: { en: 'Job title', de: 'Position', pl: 'Stanowisko', nb: 'Stilling' },
  title: { en: 'Title', de: 'Titel', pl: 'Tytuł', nb: 'Tittel' },
  person: { en: 'Person', de: 'Person', pl: 'Osoba', nb: 'Person' },
  pipeline: { en: 'Pipeline', de: 'Pipeline', pl: 'Lejek', nb: 'Pipeline' },
  stage: { en: 'Stage', de: 'Phase', pl: 'Etap', nb: 'Fase' },
  amount: { en: 'Amount (minor units)', de: 'Betrag (kleinste Einheit)', pl: 'Kwota (jednostki mniejsze)', nb: 'Beløp (minste enhet)' },
  currency: { en: 'Currency', de: 'Währung', pl: 'Waluta', nb: 'Valuta' },
  closeDate: { en: 'Close date', de: 'Abschlussdatum', pl: 'Data zamknięcia', nb: 'Avslutningsdato' },
  customerNumber: { en: 'Customer number', de: 'Kundennummer', pl: 'Numer klienta', nb: 'Kundenummer' },
  source: { en: 'Source', de: 'Quelle', pl: 'Źródło', nb: 'Kilde' },
  legalBasis: { en: 'Legal basis', de: 'Rechtsgrundlage', pl: 'Podstawa prawna', nb: 'Rettslig grunnlag' },
} as const

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

function splitExternalIdsCell(raw: unknown): string[] {
  const s = str(raw)
  if (!s) return []
  return s
    .split(/[,|\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function parseImportExternalIds(raw: unknown): string[] {
  const parts = splitExternalIdsCell(raw)
  if (!parts.length) return []
  return collectExternalIds(parts)
}

function firstValidExternalId(raw: unknown): string | null {
  for (const part of splitExternalIdsCell(raw)) {
    const norm = normalizeExternalId(part)
    if (norm) return norm
  }
  return null
}

async function recordOf(ctx: Ctx, collection: keyof Collections & string, id: string): Promise<WrittenRecord> {
  const r = (await ctx.db.collection(collection).get(id)) as { version: number } | null
  return { collection, id, version: r?.version ?? 1 }
}

async function findOrganizationsByExternalIdDomainOrName(values: readonly string[], ctx: Ctx): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>()
  const [orgs, doms, exts] = await Promise.all([
    listAll(ctx, 'organizations'),
    listAll(ctx, 'organizationDomains'),
    listAll(ctx, 'organizationExternalIds'),
  ])
  const byExternalId = new Map(exts.map((e) => [e.externalId, e.organization]))
  const byDomain = new Map(doms.map((d) => [d.domain.toLowerCase(), d.organization]))
  const byName = new Map<string, string | null>()
  for (const o of orgs) {
    if (o.state === 'merged') continue
    const key = normalizeNameKey(o.name)
    if (!key) continue
    byName.set(key, byName.has(key) ? null : o.id)
  }
  for (const raw of values) {
    const normExt = normalizeExternalId(raw)
    if (normExt && byExternalId.has(normExt)) {
      out.set(raw, byExternalId.get(normExt)!)
      continue
    }
    const normDomain = normalizeDomain(raw)
    if (normDomain && byDomain.has(normDomain)) {
      out.set(raw, byDomain.get(normDomain)!)
      continue
    }
    const key = normalizeNameKey(raw)
    const hit = key ? byName.get(key) : null
    if (hit) out.set(raw, hit)
  }
  return out
}

async function findPeopleByExternalIdEmailOrName(values: readonly string[], ctx: Ctx): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>()
  const [people, emails, exts] = await Promise.all([
    listAll(ctx, 'people'),
    listAll(ctx, 'personEmails'),
    listAll(ctx, 'personExternalIds'),
  ])
  const liveIds = new Set(people.filter((p) => isLivePersonState(p.state)).map((p) => p.id))
  const byExternalId = new Map(exts.map((e) => [e.externalId, e.person]))
  const byEmail = new Map<string, string | null>()
  for (const e of emails) {
    if (!liveIds.has(e.person)) continue
    const addr = e.address.toLowerCase()
    const prev = byEmail.get(addr)
    if (prev === undefined) byEmail.set(addr, e.person)
    else if (prev !== e.person) byEmail.set(addr, null)
  }
  const byName = new Map<string, string | null>()
  for (const p of people) {
    if (!isLivePersonState(p.state)) continue
    const key = normalizeNameKey(p.name)
    if (!key) continue
    byName.set(key, byName.has(key) ? null : p.id)
  }
  for (const raw of values) {
    const normExt = normalizeExternalId(raw)
    if (normExt && byExternalId.has(normExt)) {
      out.set(raw, byExternalId.get(normExt)!)
      continue
    }
    const normEmail = normalizeEmail(raw)
    const emailHit = normEmail ? byEmail.get(normEmail) : null
    if (emailHit) {
      out.set(raw, emailHit)
      continue
    }
    const key = normalizeNameKey(raw)
    const hit = key ? byName.get(key) : null
    if (hit) out.set(raw, hit)
  }
  return out
}

async function resolveImportPersonMatch(
  ctx: Ctx,
  params: { externalIds: readonly string[]; email: string | null; name: string; phone?: string | null; linkedinUrl?: string | null },
): Promise<string | null> {
  if (params.externalIds.length) {
    const extRows = await ctx.db
      .collection('personExternalIds')
      .list({ where: { externalId: { in: [...params.externalIds] } }, limit: params.externalIds.length })
    const survivorIds = new Set<string>()
    for (const r of extRows) {
      const survivor = await resolveMergedPerson(ctx, r.person)
      if (isLivePersonState(survivor.state)) survivorIds.add(survivor.id)
    }
    if (survivorIds.size > 1) {
      throw conflict('Supplied external IDs point to different people')
    }
    if (survivorIds.size === 1) return [...survivorIds][0]!
  }

  // The same matching the upsert uses, so a row "skip existing" calls new is never written over someone.
  const phone = params.phone ? validateOptionalPhone(params.phone, 'phone') : null
  const linkedinUrl = params.linkedinUrl ? validateOptionalUrl(params.linkedinUrl, 'linkedinUrl') : null
  return matchByContact(ctx, {
    emails: params.email ? [params.email] : [],
    phone: phone?.normalized ?? null,
    linkedinKey: linkedinUrl ? normalizeLinkedinKey(linkedinUrl) : null,
    nameKey: normalizeNameKey(params.name),
  })
}

async function reverseRecords(records: readonly WrittenRecord[], ctx: Ctx): Promise<void> {
  const order = [
    'dealHistory',
    'deals',
    'affiliations',
    'consents',
    'customerNumbers',
    'personPhones',
    'personEmails',
    'personExternalIds',
    'people',
    'organizationDomains',
    'organizationExternalIds',
    'organizations',
  ]
  const sorted = [...records].sort((a, b) => order.indexOf(a.collection) - order.indexOf(b.collection))
  for (const r of sorted) {
    const existing = await ctx.db.collection(r.collection as keyof Collections & string).get(r.id)
    if (existing) await deleteAndPurge(ctx, r.collection as keyof Collections & string, r.id)
  }
}

export const organizationsTarget: Target = {
  labels: L.organizations,
  fields: {
    name: { input: f.string({ required: true, maxLength: 200 }), labels: L.name, aliases: ['Company', 'Company Name', 'Unternehmen', 'Firma'] },
    domain: { input: f.string({ maxLength: 253 }), labels: L.domain, aliases: ['Company Domain', 'Website Domain'] },
    externalIds: { input: f.string({ maxLength: 2_000 }), labels: L.externalIds, aliases: ['External ID', 'External Id', 'Externe ID', 'HubSpot ID'] },
    website: { input: f.string({ maxLength: 500 }), labels: L.website, aliases: ['URL'] },
    industry: { input: f.string({ maxLength: 120 }), labels: L.industry },
    sizeRange: { input: f.string({ maxLength: 60 }), labels: L.sizeRange, aliases: ['Employees', 'Company Size'] },
    country: { input: f.string({ maxLength: 10 }), labels: L.country },
    address: { input: f.text({ maxLength: 1_000 }), labels: L.address },
    phone: { input: f.string({ maxLength: 40 }), labels: L.phone, aliases: ['Phone Number', 'Telefonnummer'] },
    parent: {
      input: f.string({ maxLength: 253 }),
      labels: L.parent,
      aliases: ['Parent', 'Parent Company', 'Parent Domain', 'Muttergesellschaft'],
      lookup: 'parent',
    },
    customerNumber: { input: f.string({ maxLength: 40 }), labels: L.customerNumber, aliases: ['Customer Number', 'Kundennummer', 'Numer klienta', 'Kundenummer'] },
  },
  lookups: {
    parent: {
      labels: L.parent,
      rows: true,
      find: (values, ctx) => findOrganizationsByExternalIdDomainOrName(values, ctx as Ctx),
    },
  },
  needs: [['name']],
  key: (values) => {
    const ext = firstValidExternalId(values.externalIds)
    if (ext) return ext
    const d = normalizeDomain(values.domain)
    return d ?? null
  },
  allowed: async (ctx) => requireAdmin(ctx as Ctx),
  async check(row, c) {
    const ctx = c as Ctx
    const name = cleanText(row.values.name)
    if (!name) throw invalid('Organization name is required', ['name: required'])
    const externalIds = parseImportExternalIds(row.values.externalIds)
    const rawDomain = str(row.values.domain)
    const domain = rawDomain ? normalizeDomain(rawDomain) : null
    if (rawDomain && !domain) throw invalid(`Invalid domain "${rawDomain}"`, ['domain: invalid hostname'])
    const rawPhone = str(row.values.phone)
    if (rawPhone && !normalizePhone(rawPhone)) {
      throw invalid(`Invalid phone "${rawPhone}"`, ['phone: must contain 5 to 20 digits'])
    }

    const survivorIds = new Set<string>()
    if (externalIds.length) {
      const extRows = await ctx.db.collection('organizationExternalIds').list({ where: { externalId: { in: externalIds } }, limit: externalIds.length })
      for (const r of extRows) {
        survivorIds.add((await resolveMergedOrganization(ctx, r.organization)).id)
      }
    }
    if (domain) {
      const [existing] = await ctx.db.collection('organizationDomains').list({ where: { domain }, limit: 1 })
      if (existing) survivorIds.add((await resolveMergedOrganization(ctx, existing.organization)).id)
    }
    if (survivorIds.size > 1) {
      throw conflict('Supplied identifiers point to different organizations')
    }
    const matchedOrgId = [...survivorIds][0] ?? null

    if (row.refs.parent && matchedOrgId) {
      await assertNoParentCycle(ctx, matchedOrgId, row.refs.parent)
    }

    const rawCn = str(row.values.customerNumber)
    if (rawCn) {
      const cn = normalizeCustomerNumber(rawCn)
      if (!cn) throw invalid(`Invalid customerNumber "${rawCn}"`, ['customerNumber: digits only'])
      const [taken] = await ctx.db.collection('customerNumbers').list({ where: { number: cn }, limit: 1 })
      if (taken && taken.organization !== matchedOrgId) {
        throw conflict(`Customer number "${cn}" is already in use`)
      }
    }
    if (matchedOrgId) return row.existing === 'skip' ? 'skip' : 'update'
    return 'create'
  },
  async write(row, c) {
    const ctx = c as Ctx
    const name = cleanText(row.values.name)
    if (!name) throw invalid('Organization name is required', ['name: required'])
    const externalIds = parseImportExternalIds(row.values.externalIds)
    const rawDomain = str(row.values.domain)
    const domain = rawDomain ? normalizeDomain(rawDomain) : null
    if (rawDomain && !domain) throw invalid(`Invalid domain "${rawDomain}"`, ['domain: invalid hostname'])

    if (row.existing === 'skip') {
      if (externalIds.length) {
        const extRows = await ctx.db.collection('organizationExternalIds').list({ where: { externalId: { in: externalIds } }, limit: 1 })
        if (extRows.length) return { status: 'skipped' }
      }
      if (domain) {
        const [existing] = await ctx.db.collection('organizationDomains').list({ where: { domain }, limit: 1 })
        if (existing) return { status: 'skipped' }
      }
    }

    const res = await upsertOrganizationCore(
      ctx,
      {
        name,
        domain: domain ?? undefined,
        externalIds: externalIds.length ? externalIds : undefined,
        website: str(row.values.website),
        industry: str(row.values.industry),
        sizeRange: str(row.values.sizeRange),
        country: str(row.values.country),
        address: str(row.values.address),
        phone: str(row.values.phone),
        parent: row.refs.parent ?? undefined,
      },
      { mode: 'overwrite' },
    )

    let cnIndexId: string | null = null
    const rawCn = str(row.values.customerNumber)
    if (rawCn) {
      const cnRes = await setRecordCustomerNumber(ctx, { kind: 'organization', id: res.id }, rawCn)
      cnIndexId = cnRes.indexId
    }

    if (!res.created) return { status: 'updated' }
    const records: WrittenRecord[] = [await recordOf(ctx, 'organizations', res.id)]
    if (domain) {
      const [domRow] = await ctx.db.collection('organizationDomains').list({ where: { organization: res.id, domain }, limit: 1 })
      if (domRow) records.push(await recordOf(ctx, 'organizationDomains', domRow.id))
    }
    if (externalIds.length) {
      const extRows = await listAll(ctx, 'organizationExternalIds', { organization: res.id })
      for (const e of extRows) records.push(await recordOf(ctx, 'organizationExternalIds', e.id))
    }
    if (cnIndexId) {
      records.push(await recordOf(ctx, 'customerNumbers', cnIndexId))
    }
    return { status: 'created', records }
  },
  reverse: (records, c) => reverseRecords(records, c as Ctx),
}

export const peopleTarget: Target = {
  labels: L.people,
  fields: {
    name: { input: f.string({ maxLength: 200 }), labels: L.name, aliases: ['Full Name', 'Contact Name'] },
    givenName: { input: f.string({ maxLength: 100 }), labels: L.givenName, aliases: ['First Name', 'Vorname', 'Imię', 'Fornavn'] },
    familyName: { input: f.string({ maxLength: 100 }), labels: L.familyName, aliases: ['Last Name', 'Surname', 'Nachname', 'Nazwisko', 'Etternavn'] },
    salutation: { input: f.string({ maxLength: 60 }), labels: L.salutation, aliases: ['Prefix', 'Anrede'] },
    formOfAddress: { input: f.string({ maxLength: 20 }), labels: L.formOfAddress, aliases: ['Address Form', 'Anredeform'] },
    language: { input: f.string({ maxLength: 35 }), labels: L.language, aliases: ['Locale', 'Lang', 'Sprache', 'Język', 'Språk'] },
    kind: { input: f.string({ maxLength: 20 }), labels: L.kind, aliases: ['Customer Kind', 'Kundenart', 'Typ klienta', 'Kundetype'] },
    email: { input: f.string({ maxLength: 320 }), labels: L.email, aliases: ['Work Email', 'Email Address'] },
    externalIds: { input: f.string({ maxLength: 2_000 }), labels: L.externalIds, aliases: ['External ID', 'External Id', 'Externe ID', 'HubSpot ID'] },
    phone: { input: f.string({ maxLength: 40 }), labels: L.phone, aliases: ['Phone Number'] },
    address: { input: f.text({ maxLength: 1_000 }), labels: L.address, aliases: ['Postal Address', 'Street Address', 'Adresse', 'Anschrift'] },
    linkedinUrl: { input: f.string({ maxLength: 500 }), labels: L.linkedinUrl, aliases: ['LinkedIn URL'] },
    organization: {
      input: f.string({ maxLength: 253 }),
      labels: L.organization,
      aliases: ['Company', 'Company Domain', 'Account'],
      lookup: 'organization',
    },
    jobTitle: { input: f.string({ maxLength: 200 }), labels: L.jobTitle, aliases: ['Title', 'Role'] },
    customerNumber: { input: f.string({ maxLength: 40 }), labels: L.customerNumber, aliases: ['Customer Number', 'Kundennummer', 'Numer klienta', 'Kundenummer'] },
    source: { input: f.string({ maxLength: 200 }), labels: L.source },
    legalBasis: { input: f.string({ maxLength: 60 }), labels: L.legalBasis, aliases: ['Legal Basis', 'Rechtsgrundlage'] },
  },
  lookups: {
    organization: {
      labels: L.organization,
      find: (values, ctx) => findOrganizationsByExternalIdDomainOrName(values, ctx as Ctx),
      async create(value, ctx) {
        const domain = normalizeDomain(value)
        await upsertOrganizationCore(ctx as Ctx, { name: value, ...(domain ? { domain } : {}) }, { mode: 'fillEmpty' })
      },
    },
  },
  needs: [['name', 'givenName', 'familyName']],
  key: (values) => {
    const ext = firstValidExternalId(values.externalIds)
    if (ext) return ext
    const e = normalizeEmail(values.email)
    return e ?? null
  },
  allowed: async (ctx) => requireAdmin(ctx as Ctx),
  async check(row, c) {
    const ctx = c as Ctx
    const name = derivePersonName(row.values.name, row.values.givenName, row.values.familyName)
    if (!name) throw invalid('Person name (or givenName / familyName) is required', ['name: required'])
    const externalIds = parseImportExternalIds(row.values.externalIds)
    const rawEmail = str(row.values.email)
    const email = rawEmail ? normalizeEmail(rawEmail) : null
    if (rawEmail && !email) throw invalid(`Invalid email "${rawEmail}"`, ['email: invalid'])
    const rawPhone = str(row.values.phone)
    if (rawPhone && !normalizePhone(rawPhone)) {
      throw invalid(`Invalid phone "${rawPhone}"`, ['phone: must contain 5 to 20 digits'])
    }
    const rawForm = str(row.values.formOfAddress)
    if (rawForm && !(FORMS_OF_ADDRESS as readonly string[]).includes(rawForm.toLowerCase())) {
      throw invalid(`Invalid formOfAddress "${rawForm}"`, [`formOfAddress: one of ${FORMS_OF_ADDRESS.join(', ')}`])
    }
    const rawLang = str(row.values.language)
    if (rawLang && !normalizeLanguage(rawLang)) {
      throw invalid(`Invalid language "${rawLang}"`, ['language: expected BCP 47 tag'])
    }
    const rawKind = str(row.values.kind)
    if (rawKind && !(PERSON_KINDS as readonly string[]).includes(rawKind.toLowerCase())) {
      throw invalid(`Invalid kind "${rawKind}"`, [`kind: one of ${PERSON_KINDS.join(', ')}`])
    }

    const matchedPersonId = await resolveImportPersonMatch(ctx, { externalIds, email, name, phone: str(row.values.phone), linkedinUrl: str(row.values.linkedinUrl) })

    const rawCn = str(row.values.customerNumber)
    if (rawCn) {
      const cn = normalizeCustomerNumber(rawCn)
      if (!cn) throw invalid(`Invalid customerNumber "${rawCn}"`, ['customerNumber: digits only'])
      const [taken] = await ctx.db.collection('customerNumbers').list({ where: { number: cn }, limit: 1 })
      if (taken && taken.person !== matchedPersonId) {
        throw conflict(`Customer number "${cn}" is already in use`)
      }
    }
    const rawBasis = str(row.values.legalBasis)
    if (rawBasis && !(LEGAL_BASES as readonly string[]).includes(rawBasis)) {
      throw invalid(`Invalid legalBasis "${rawBasis}"`, [`legalBasis: one of ${LEGAL_BASES.join(', ')}`])
    }
    if (matchedPersonId) return row.existing === 'skip' ? 'skip' : 'update'
    return 'create'
  },
  async write(row, c) {
    const ctx = c as Ctx
    const name = derivePersonName(row.values.name, row.values.givenName, row.values.familyName)
    if (!name) throw invalid('Person name (or givenName / familyName) is required', ['name: required'])
    const externalIds = parseImportExternalIds(row.values.externalIds)
    const rawEmail = str(row.values.email)
    const email = rawEmail ? normalizeEmail(rawEmail) : null
    if (rawEmail && !email) throw invalid(`Invalid email "${rawEmail}"`, ['email: invalid'])

    if (row.existing === 'skip') {
      const matched = await resolveImportPersonMatch(ctx, { externalIds, email, name, phone: str(row.values.phone), linkedinUrl: str(row.values.linkedinUrl) })
      if (matched) return { status: 'skipped' }
    }

    const rawForm = str(row.values.formOfAddress)
    const formOfAddress = rawForm ? (rawForm.toLowerCase() as FormOfAddress) : undefined
    const rawKind = str(row.values.kind)
    const kind = rawKind ? (rawKind.toLowerCase() as PersonKind) : undefined

    const res = await upsertPersonCore(
      ctx,
      {
        name,
        givenName: str(row.values.givenName),
        familyName: str(row.values.familyName),
        salutation: str(row.values.salutation),
        formOfAddress,
        language: str(row.values.language),
        kind,
        email: email ?? undefined,
        externalIds: externalIds.length ? externalIds : undefined,
        phone: str(row.values.phone),
        address: str(row.values.address),
        linkedinUrl: str(row.values.linkedinUrl),
      },
      { mode: 'overwrite', defaultKind: row.refs.organization ? 'business' : 'private' },
    )

    const source = str(row.values.source)
    const rawBasis = str(row.values.legalBasis) as LegalBasis | undefined
    if (source !== undefined || rawBasis !== undefined) {
      await updatePersonCore(ctx, res.id, {
        ...(source !== undefined ? { source } : {}),
        ...(rawBasis !== undefined ? { legalBasis: rawBasis } : {}),
      })
    }

    let cnIndexId: string | null = null
    const rawCn = str(row.values.customerNumber)
    if (rawCn) {
      const cnRes = await setRecordCustomerNumber(ctx, { kind: 'person', id: res.id }, rawCn)
      cnIndexId = cnRes.indexId
    }

    const records: WrittenRecord[] = []
    if (res.created) {
      records.push(await recordOf(ctx, 'people', res.id))
      if (email) {
        const [eRow] = await ctx.db.collection('personEmails').list({ where: { person: res.id, address: email }, limit: 1 })
        if (eRow) records.push(await recordOf(ctx, 'personEmails', eRow.id))
      }
      if (externalIds.length) {
        const extRows = await listAll(ctx, 'personExternalIds', { person: res.id })
        for (const e of extRows) records.push(await recordOf(ctx, 'personExternalIds', e.id))
      }
      const phones = await listAll(ctx, 'personPhones', { person: res.id })
      for (const p of phones) records.push(await recordOf(ctx, 'personPhones', p.id))
      if (cnIndexId) {
        records.push(await recordOf(ctx, 'customerNumbers', cnIndexId))
      }
    }

    const orgId = row.refs.organization
    if (orgId) {
      const linked = await linkAffiliationCore(ctx, {
        person: res.id,
        organization: orgId,
        title: str(row.values.jobTitle),
        primary: true,
      })
      if (linked.created && res.created) {
        records.push(await recordOf(ctx, 'affiliations', linked.id))
      }
    }

    return res.created ? { status: 'created', records } : { status: 'updated' }
  },
  reverse: (records, c) => reverseRecords(records, c as Ctx),
}

export const dealsTarget: Target = {
  labels: L.deals,
  fields: {
    title: { input: f.string({ required: true, maxLength: 200 }), labels: L.title, aliases: ['Deal Name', 'Opportunity'] },
    organization: { input: f.string({ maxLength: 253 }), labels: L.organization, aliases: ['Company', 'Account'], lookup: 'organization' },
    person: { input: f.string({ maxLength: 320 }), labels: L.person, aliases: ['Contact', 'Contact Email'], lookup: 'person' },
    pipeline: { input: f.string({ maxLength: 60 }), labels: L.pipeline },
    stage: { input: f.string({ maxLength: 60 }), labels: L.stage },
    amount: { input: f.number({ integer: true, min: 0 }), labels: L.amount, aliases: ['Value', 'Amount'] },
    currency: { input: f.string({ maxLength: 3 }), labels: L.currency },
    closeDate: { input: f.date(), labels: L.closeDate, aliases: ['Close Date', 'Expected Close'] },
  },
  lookups: {
    organization: {
      labels: L.organization,
      find: (values, ctx) => findOrganizationsByExternalIdDomainOrName(values, ctx as Ctx),
    },
    person: {
      labels: L.person,
      find: (values, ctx) => findPeopleByExternalIdEmailOrName(values, ctx as Ctx),
    },
  },
  needs: [['title'], ['organization', 'person']],
  allowed: async (ctx) => requireAdmin(ctx as Ctx),
  async check(row, c) {
    const ctx = c as Ctx
    const title = cleanText(row.values.title)
    if (!title) throw invalid('Deal title is required', ['title: required'])
    if (!row.refs.organization && !row.refs.person && !row.planned.includes('organization') && !row.planned.includes('person')) {
      throw invalid('A deal must reference an organization or a person')
    }
    const amount = typeof row.values.amount === 'number' ? row.values.amount : undefined
    const currency = str(row.values.currency) ? normalizeCurrency(row.values.currency) : undefined
    validateAmountCurrency(amount, currency)
    const closeDate = str(row.values.closeDate)
    if (closeDate && !isDate(closeDate)) throw invalid('Invalid closeDate', ['closeDate: YYYY-MM-DD'])
    if (str(row.values.pipeline) || str(row.values.stage)) {
      const def = await ensureDefaultPipeline(ctx)
      const pipeKey = str(row.values.pipeline) ?? def.key
      const [pipe] = await ctx.db.collection('pipelines').list({ where: { key: pipeKey }, limit: 1 })
      if (!pipe) throw invalid(`Unknown pipeline "${pipeKey}"`)
      if (str(row.values.stage)) {
        const [st] = await ctx.db.collection('stages').list({ where: { pipeline: pipe.id, key: str(row.values.stage)! }, limit: 1 })
        if (!st) throw invalid(`Unknown stage "${str(row.values.stage)}" in pipeline "${pipeKey}"`)
      }
    }
    return 'create'
  },
  async write(row, c) {
    const ctx = c as Ctx
    const title = cleanText(row.values.title)
    if (!title) throw invalid('Deal title is required', ['title: required'])
    const amount = typeof row.values.amount === 'number' ? row.values.amount : undefined
    const currency = str(row.values.currency) ? normalizeCurrency(row.values.currency) : undefined
    const res = await openDealCore(ctx, {
      title,
      organization: row.refs.organization ?? null,
      person: row.refs.person ?? null,
      pipeline: str(row.values.pipeline) ?? null,
      stage: str(row.values.stage) ?? null,
      amount: amount ?? null,
      currency: currency ?? null,
      closeDate: str(row.values.closeDate) ?? null,
    })
    const records: WrittenRecord[] = [await recordOf(ctx, 'deals', res.id)]
    const hist = await listAll(ctx, 'dealHistory', { deal: res.id })
    for (const h of hist) records.push(await recordOf(ctx, 'dealHistory', h.id))
    return { status: 'created', records }
  },
  reverse: (records, c) => reverseRecords(records, c as Ctx),
}

export const crmImport = defineImport(app, {
  targets: {
    organizations: organizationsTarget,
    people: peopleTarget,
    deals: dealsTarget,
  },
})
