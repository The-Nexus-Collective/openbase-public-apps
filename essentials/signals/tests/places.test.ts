import { OpenBaseError } from '@openbase/app-sdk/server'
import { describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { listAllFormat } from '../server/contracts'
import { PLACES_FIELD_MASK, PLACES_SEARCH_URL, parsePlacesPage, searchPlacesPage, type NormalizedPlace } from '../server/places/client'
import {
  buildContactCandidateUrls,
  defaultOwnerRole,
  extractCompactContactLines,
  extractEmailsFromHtml,
  extractEmailsFromMarkdown,
  findContactPageLinks,
  parseOwnerExtraction,
  pickBestEmail,
  resolveLinkedOwner,
  selectBestPageForOwnerExtraction,
} from '../server/places/contact-extraction'
import {
  cityFromAddress,
  domainFromUrl,
  evaluateDomainCheck,
  evaluatePlaceGates,
  isBlockedHost,
  isPlatformDomain,
  isSameBusinessDomain,
  isSharedHostingDomain,
  passesIcp,
  PLATFORM_DOMAINS,
  registrableDomain,
  scoreCompany,
  SHARED_HOSTING_SUFFIXES,
} from '../server/places/gates'
import {
  advanceLocalityCursorBySearches,
  buildEffectiveLocalities,
  buildSearchPlan,
  nextLocalities,
  placesMaxResults,
  recordSearchedLocality,
  rotateQueries,
  selectPlacesRunSlice,
} from '../server/places/plan'
import { initPlacesRun, runPlacesStep } from '../server/places/runner'
import { isActiveAngleState, pauseLegacyPlanIfNeeded } from '../server/sourcing'
import {
  stepContactExtractionRead,
  verifyCandidatesForDossier,
  zeroTally,
  type Ctx,
  type ExtractionWorkState,
  type Plan,
  type SourcedPersonRecord,
} from '../server/sourcing-pipeline'

const BASE_PLACE: NormalizedPlace = {
  placeId: 'ChIJ-123',
  name: 'Salon am Markt',
  websiteUri: 'https://www.salon-am-markt.de',
  formattedAddress: 'Marktstraße 1, 44787 Bochum, Deutschland',
  phone: '+49 234 1234',
  rating: 4.8,
  userRatingCount: 73,
  businessStatus: 'OPERATIONAL',
  primaryType: 'Friseursalon',
  placeTypes: ['hair_salon', 'beauty_salon'],
}

describe('Google Places search plan and cursors', () => {
  const queries = ['Friseur', 'Fahrradladen', 'Physiotherapie']
  const localities = ['Hamburg', 'Norderstedt']

  it('builds a locality-major search plan so every query runs in the first locality before moving on', () => {
    expect(buildSearchPlan(queries, localities)).toEqual([
      { query: 'Friseur', locality: 'Hamburg' },
      { query: 'Fahrradladen', locality: 'Hamburg' },
      { query: 'Physiotherapie', locality: 'Hamburg' },
      { query: 'Friseur', locality: 'Norderstedt' },
      { query: 'Fahrradladen', locality: 'Norderstedt' },
      { query: 'Physiotherapie', locality: 'Norderstedt' },
    ])
    expect(buildSearchPlan([], localities)).toEqual([])
    expect(buildSearchPlan(queries, [])).toEqual([])
  })

  it('rotates queries and wraps negative or out-of-range cursors', () => {
    expect(rotateQueries(queries, 0)).toEqual({ ordered: queries, nextCursor: 1 })
    expect(rotateQueries(queries, 2)).toEqual({
      ordered: ['Physiotherapie', 'Friseur', 'Fahrradladen'],
      nextCursor: 0,
    })
    expect(rotateQueries(queries, -1)).toEqual(rotateQueries(queries, 2))
    expect(rotateQueries([], 3)).toEqual({ ordered: [], nextCursor: 0 })
  })

  it('selects circular locality slices and advances only by actually searched localities', () => {
    expect(nextLocalities(['Berlin', 'Hamburg', 'Munich', 'Cologne'], 3, 3)).toEqual({
      picked: ['Cologne', 'Berlin', 'Hamburg'],
      nextCursor: 2,
    })
    expect(nextLocalities(['Berlin', 'Hamburg'], 1, 3)).toEqual({
      picked: ['Berlin', 'Hamburg'],
      nextCursor: 0,
    })
    expect(
      advanceLocalityCursorBySearches(
        ['Berlin', 'Hamburg', 'Munich', 'Cologne'],
        0,
        ['Berlin', 'Berlin'],
      ),
    ).toBe(1)
    expect(recordSearchedLocality(['Berlin'], 'Berlin')).toEqual(['Berlin'])
    expect(recordSearchedLocality(['Berlin'], 'Hamburg')).toEqual(['Berlin', 'Hamburg'])
  })

  it('keeps manual localities first and deduplicates country cache case-insensitively', () => {
    expect(
      buildEffectiveLocalities(['Potsdam', 'Berlin'], ['Berlin', 'Hamburg', 'potsdam', 'Munich']),
    ).toEqual(['Potsdam', 'Berlin', 'Hamburg', 'Munich'])
    const slice = selectPlacesRunSlice({
      queries: ['Physiotherapie', 'Ergotherapie'],
      manualLocalities: ['Potsdam'],
      cachedLocalities: ['Berlin', 'Hamburg', 'Munich'],
      queryCursor: 1,
      localityCursor: 0,
      localitiesPerRun: 2,
    })
    expect(slice.orderedQueries).toEqual(['Ergotherapie', 'Physiotherapie'])
    expect(slice.nextQueryCursor).toBe(0)
    expect(slice.pickedLocalities).toEqual(['Potsdam', 'Berlin'])
    expect(slice.searchPlan).toHaveLength(4)
    expect(placesMaxResults(1)).toBe(20)
    expect(placesMaxResults(99)).toBe(60)
  })
})

describe('Google Places HTTP client', () => {
  it('calls Google Places through ctx.connectors.request without sending X-Goog-Api-Key, sends the field mask, and parses one page', async () => {
    const calls: Array<{ connector: string; account: string; url: string; headers?: Record<string, string>; body?: string }> = []
    const connectors = {
      request: async (req: { connector: string; account: string; url: string; headers?: Record<string, string>; body?: string }) => {
        calls.push(req)
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            places: [
              {
                id: 'ChIJ-1',
                displayName: { text: 'Praxis Nord' },
                websiteUri: 'https://praxis-nord.de',
                formattedAddress: 'Hauptstr. 5, 20095 Hamburg',
                internationalPhoneNumber: '+49 40 1234',
                rating: 4.9,
                userRatingCount: 42,
                businessStatus: 'OPERATIONAL',
                primaryType: 'physiotherapist',
                primaryTypeDisplayName: { text: 'Physiotherapie' },
                types: ['physiotherapist', 'health'],
              },
            ],
            nextPageToken: 'tok-page-2',
          }),
        }
      },
    }

    const res = await searchPlacesPage(connectors, 'acc-places', {
      query: 'Physiotherapie',
      locality: 'Hamburg',
      languageCode: 'de',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.places).toHaveLength(1)
    expect(res.places[0]).toMatchObject({
      placeId: 'ChIJ-1',
      name: 'Praxis Nord',
      websiteUri: 'https://praxis-nord.de',
      businessStatus: 'OPERATIONAL',
      primaryType: 'Physiotherapie',
      placeTypes: ['physiotherapist', 'health'],
    })
    expect(res.nextPageToken).toBe('tok-page-2')
    expect(calls[0]!.connector).toBe('http_api')
    expect(calls[0]!.account).toBe('acc-places')
    expect(calls[0]!.url).toBe(PLACES_SEARCH_URL)
    expect(calls[0]!.headers?.['X-Goog-Api-Key']).toBeUndefined()
    expect(calls[0]!.headers?.['X-Goog-FieldMask']).toBe(PLACES_FIELD_MASK)
    expect(JSON.parse(calls[0]!.body!)).toEqual({
      textQuery: 'Physiotherapie in Hamburg',
      languageCode: 'de',
      pageSize: 20,
    })
  })

  it('handles 3xx redirects safely and handles invalid JSON', async () => {
    const redirectConnectors = {
      request: async () => ({ status: 302, headers: { location: 'https://evil.example' }, body: '' }),
    }
    expect(
      await searchPlacesPage(redirectConnectors, 'acc-places', { query: 'Dentist', locality: 'Berlin', languageCode: 'de' }),
    ).toEqual({ ok: false, reason: 'unavailable', status: 302 })

    expect(parsePlacesPage('not-json')).toBeNull()
  })
})

describe('Google Places gates, platform domains, ICP gate and scoring', () => {
  it('enforces gates in order: operational -> website -> platform domain -> blocklist', () => {
    expect(evaluatePlaceGates({ ...BASE_PLACE, businessStatus: 'CLOSED_TEMPORARILY' })).toEqual({
      pass: false,
      reason: 'closed',
      domain: null,
    })
    expect(evaluatePlaceGates({ ...BASE_PLACE, websiteUri: null })).toEqual({
      pass: false,
      reason: 'no_website',
      domain: null,
    })
    expect(evaluatePlaceGates({ ...BASE_PLACE, websiteUri: 'http://localhost:8080' })).toEqual({
      pass: false,
      reason: 'no_website',
      domain: null,
    })
    expect(evaluatePlaceGates({ ...BASE_PLACE, websiteUri: 'https://m.facebook.com/salonammarkt' })).toEqual({
      pass: false,
      reason: 'platform_domain',
      domain: 'm.facebook.com',
    })
    expect(
      evaluatePlaceGates(BASE_PLACE, { domains: ['salon-am-markt.de'] }),
    ).toEqual({
      pass: false,
      reason: 'blocked',
      domain: 'salon-am-markt.de',
    })
    expect(
      evaluatePlaceGates(BASE_PLACE, { placeTypes: ['hair_salon'] }),
    ).toEqual({
      pass: false,
      reason: 'blocked',
      domain: 'salon-am-markt.de',
    })
    expect(evaluatePlaceGates(BASE_PLACE)).toEqual({ pass: true, domain: 'salon-am-markt.de' })
  })

  it('drops every configured platform domain and its subdomains', () => {
    for (const domain of PLATFORM_DOMAINS) {
      expect(isPlatformDomain(domain)).toBe(true)
      expect(isPlatformDomain(`m.${domain}`)).toBe(true)
    }
    expect(isPlatformDomain('salon-am-markt.de')).toBe(false)
  })

  it('blocks private/loopback/internal hosts and allows public hosts', () => {
    for (const host of ['localhost', 'router.local', 'db.internal', '127.0.0.1', '10.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.1', '::1', 'fe80::1']) {
      expect(isBlockedHost(host), host).toBe(true)
    }
    for (const host of ['salon-am-markt.de', '172.15.0.1', '8.8.8.8']) {
      expect(isBlockedHost(host), host).toBe(false)
    }
    expect(domainFromUrl('https://www.salon-am-markt.de/kontakt')).toBe('salon-am-markt.de')
    expect(cityFromAddress(BASE_PLACE.formattedAddress)).toBe('Bochum')
  })

  it('holds candidates when lead@1.checkDomain is unavailable (none or error) and maps rejection reasons', () => {
    expect(evaluateDomainCheck({ status: 'none' })).toEqual({ decision: 'hold', reason: 'check_unavailable' })
    expect(evaluateDomainCheck({ status: 'error' })).toEqual({ decision: 'hold', reason: 'check_unavailable' })
    expect(evaluateDomainCheck({ status: 'ok', result: { eligible: true, reason: null } })).toEqual({ decision: 'pass' })
    expect(evaluateDomainCheck({ status: 'ok', result: { eligible: false, reason: 'in_pipeline' } })).toEqual({
      decision: 'drop',
      dropReason: 'already_in_pipeline',
    })
    expect(evaluateDomainCheck({ status: 'ok', result: { eligible: false, reason: 'cooldown' } })).toEqual({
      decision: 'drop',
      dropReason: 'cooldown',
    })
    expect(evaluateDomainCheck({ status: 'ok', result: { eligible: false, reason: 'contacted_90d' } })).toEqual({
      decision: 'drop',
      dropReason: 'contacted_90d',
    })
    expect(evaluateDomainCheck({ status: 'ok', result: { eligible: false, reason: 'blocked' } })).toEqual({
      decision: 'drop',
      dropReason: 'blocked',
    })
    expect(evaluateDomainCheck({ status: 'ok', result: { eligible: false, reason: 'suppressed' } })).toEqual({
      decision: 'drop',
      dropReason: 'suppressed',
    })
  })

  it('evaluates deterministic ICP gate and company score', () => {
    expect(passesIcp({ employees: 25, country: 'Germany', industry: 'Physiotherapy' }, { companySize: ['10-50'], geography: ['Germany'] })).toEqual({ pass: true })
    expect(passesIcp({ employees: 500, country: 'Germany' }, { companySize: ['10-50'], geography: ['Germany'] })).toMatchObject({ pass: false, failedCheck: 'size' })
    expect(passesIcp({ employees: null, country: 'France' }, { companySize: ['10-50'], geography: ['Germany'] })).toMatchObject({ pass: false, failedCheck: 'geo' })
    expect(passesIcp({ employees: 20, country: 'Germany', industry: 'Gambling' }, { companySize: [], geography: [] }, ['gambling'])).toMatchObject({ pass: false, failedCheck: 'industry' })
    expect(scoreCompany({ domain: 'salon.de', employees: 20, city: 'Berlin', industry: 'Salon', shortDescription: 'Modern full-service hair salon in central Berlin with 4.9 stars.' })).toBeGreaterThanOrEqual(70)
  })
})

describe('Contact extraction from realistic Markdown fixtures & pickBestEmail ranking', () => {
  it('extracts footer email, mailto links, and (at)/(dot) obfuscated addresses from realistic Markdown', () => {
    const realisticFooterMarkdown = `
# Praxis am Stadtpark

Willkommen in unserer Physiotherapie-Praxis in Hamburg.
Visit us at stadtpark-physio.de or call +49 40 555 1234.

## Öffnungszeiten
Montag – Freitag: 08:00 – 19:00 Uhr

---
### Footer & Impressum
Verantwortlich gemäß § 5 TMG: Dr. Petra Weber
[Kontakt](/kontakt) | [Impressum](/impressum) | [Datenschutz](/datenschutz)

E-Mail: praxis (at) stadtpark-physio (dot) de
Direkt: [Termin buchen](mailto:termin@stadtpark-physio.de?subject=Termin)
Technik: webmaster@stadtpark-physio.de · noreply@stadtpark-physio.de · icon@2x.png
`
    expect(extractEmailsFromMarkdown(realisticFooterMarkdown, ['mailto:empfang@stadtpark-physio.de'])).toEqual([
      'empfang@stadtpark-physio.de',
      'termin@stadtpark-physio.de',
      'praxis@stadtpark-physio.de',
    ])

    // Word-level obfuscation works without turning "visit us at domain.de" into "us@domain.de"
    expect(extractEmailsFromMarkdown('Reach Anna at anna at salon dot de or visit us at salon.de.')).toEqual([
      'anna@salon.de',
    ])
    expect(extractEmailsFromHtml('<p>fallback@salon.de</p><a href="mailto:hallo@salon.de">Mail</a>')).toEqual([
      'hallo@salon.de',
      'fallback@salon.de',
    ])
    expect(extractEmailsFromMarkdown('anna[at]salon.de and salon.bo@web.de and demo@example.com')).toEqual([
      'anna@salon.de',
      'salon.bo@web.de',
    ])
  })

  it('ranks emails: on-domain AI pick -> role inboxes -> any business-domain -> freemail -> AI-only last', () => {
    // 1. On-domain AI pick beats role inbox
    expect(
      pickBestEmail(['info@salon.de', 'anna@salon.de', 'salon@gmail.com'], 'salon.de', 'anna@salon.de'),
    ).toBe('anna@salon.de')

    // 2. Role inbox beats arbitrary personal on-domain address when AI did not confirm one
    expect(
      pickBestEmail(['salon@gmail.com', 'anna@salon.de', 'kontakt@salon.de'], 'salon.de'),
    ).toBe('kontakt@salon.de')

    // 2b. Every local business role inbox is preferred
    for (const localPart of ['info', 'kontakt', 'praxis', 'studio', 'empfang', 'rezeption', 'anmeldung', 'office']) {
      expect(pickBestEmail(['anna@salon.de', `${localPart}@salon.de`], 'salon.de')).toBe(`${localPart}@salon.de`)
    }

    // 3. Any business-domain address beats freemail (even if AI picked the freemail)
    expect(pickBestEmail(['salon@gmail.com', 'anna@salon.de'], 'salon.de', 'salon@gmail.com')).toBe('anna@salon.de')

    // 4. Freemail beats unrelated third-party agency domain
    expect(pickBestEmail(['outsider@agency.de', 'salon@gmail.com'], 'salon.de')).toBe('salon@gmail.com')

    // 5. AI-only address without source evidence in fetched candidates is NEVER accepted (W2 review #9)
    expect(pickBestEmail([], 'salon.de', 'info@salon.de')).toBeNull()
    expect(pickBestEmail([], 'salon.de', 'person@agency.de')).toBeNull()
    expect(pickBestEmail(['outsider@agency.de'], 'salon.de', 'info@salon.de')).toBeNull()
  })

  it('attaches a named owner only when the fetched contact lines evidence the name and link them to the picked address', () => {
    const snippet = 'Impressum\nInhaberin: Dr. Clara Weber\nE-Mail: info@praxis-weber.de'
    expect(
      resolveLinkedOwner({
        ownerName: 'Dr. Clara Weber',
        ownerRole: 'Inhaberin',
        llmEmail: 'info@praxis-weber.de',
        bestEmail: 'info@praxis-weber.de',
        contactSnippet: snippet,
        contactPageEmails: ['info@praxis-weber.de'],
      }),
    ).toEqual({ ownerName: 'Dr. Clara Weber', ownerRole: 'Inhaberin' })

    // Hallucinated owner name not present on the page -> rejected
    expect(
      resolveLinkedOwner({
        ownerName: 'Max Mustermann',
        ownerRole: 'Owner',
        llmEmail: 'info@praxis-weber.de',
        bestEmail: 'info@praxis-weber.de',
        contactSnippet: snippet,
        contactPageEmails: ['info@praxis-weber.de'],
      }),
    ).toEqual({ ownerName: null, ownerRole: null })

    // Name on page but linked to a different email than bestEmail -> rejected
    expect(
      resolveLinkedOwner({
        ownerName: 'Dr. Clara Weber',
        ownerRole: 'Inhaberin',
        llmEmail: 'other@praxis-weber.de',
        bestEmail: 'info@praxis-weber.de',
        contactSnippet: snippet,
        contactPageEmails: ['info@praxis-weber.de'],
      }),
    ).toEqual({ ownerName: null, ownerRole: null })

    // Name token in local part of picked email on the same page -> accepted
    expect(
      resolveLinkedOwner({
        ownerName: 'Dr. Clara Weber',
        ownerRole: 'Inhaberin',
        llmEmail: null,
        bestEmail: 'weber@praxis-weber.de',
        contactSnippet: 'Dr. Clara Weber · weber@praxis-weber.de',
        contactPageEmails: ['weber@praxis-weber.de'],
      }),
    ).toEqual({ ownerName: 'Dr. Clara Weber', ownerRole: 'Inhaberin' })

    // Compact contact lines stay bounded and never store bulk page text
    const bigPage = `${'Lorem ipsum dolor sit amet. '.repeat(200)}\nImpressum\nDr. Clara Weber\nE-Mail: info@praxis-weber.de\n${'Footer text. '.repeat(200)}`
    const compact = extractCompactContactLines(bigPage, ['info@praxis-weber.de'])
    expect(compact).toContain('info@praxis-weber.de')
    expect(compact!.length).toBeLessThanOrEqual(500)
  })

  it('finds same-host contact/legal links resolved against redirected finalUrl and appends fallback paths', () => {
    const links = [
      'https://new-salon.de/ueber-uns',
      'https://new-salon.de/kontakt#form',
      'https://directory.example/contact',
      'mailto:info@new-salon.de',
    ]
    const md = 'See [Impressum](/recht/impressum) and [Team](/team).'
    expect(findContactPageLinks(links, 'https://new-salon.de/start', md)).toEqual([
      'https://new-salon.de/kontakt',
      'https://new-salon.de/recht/impressum',
    ])

    const withFallbacks = buildContactCandidateUrls(links, 'https://new-salon.de/start', md, 4)
    expect(withFallbacks).toEqual([
      'https://new-salon.de/kontakt',
      'https://new-salon.de/recht/impressum',
      'https://new-salon.de/impressum',
      'https://new-salon.de/contact',
    ])
  })

  it('enforces registrable domain on homepage and contact-page redirects, and handles web.read limit/forbidden/transient failures', async () => {
    expect(registrableDomain('www.salon-am-markt.de')).toBe('salon-am-markt.de')
    expect(registrableDomain('shop.clinic.co.uk')).toBe('clinic.co.uk')
    expect(isSameBusinessDomain('salon.de', 'www.salon.de')).toBe(true)
    expect(isSameBusinessDomain('salon.de', 'booking.salon.de')).toBe(true)
    expect(isSameBusinessDomain('salon.de', 'rebranded-salon.de')).toBe(false)

    const updates: Array<Record<string, unknown>> = []
    const makeCtx = (impl: () => Promise<unknown>): Ctx =>
      ({
        web: { read: impl },
        db: {
          collection: () => ({
            update: async (_id: string, patch: Record<string, unknown>) => {
              updates.push(patch)
            },
          }),
        },
      }) as unknown as Ctx

    const pageOf = (finalUrl: string, markdown: string, links: string[] = []) => async () => ({
      url: 'http://old-salon.de',
      finalUrl,
      title: 'Salon',
      markdown,
      truncated: false,
      links,
      publishedAt: null,
      language: 'de',
      screenshot: null,
      costCents: 0,
    })

    const row = { id: 'row-1', companyName: 'Old Salon' } as SourcedPersonRecord
    const baseState: ExtractionWorkState = {
      websiteUri: 'http://old-salon.de',
      businessDomain: 'old-salon.de',
      pagesRead: 0,
      pendingUrls: ['http://old-salon.de'],
      visitedUrls: [],
      readUrls: [],
      extractedEmails: [],
      contactPageUrl: null,
      contactSnippet: null,
      contactPageEmails: [],
      contactPageIsContact: false,
      readAttempts: 0,
    }

    // 1. 3xx redirect to Facebook -> dropped as platform_domain
    const tally1 = zeroTally()
    const res1 = await stepContactExtractionRead(makeCtx(pageOf('https://www.facebook.com/oldsalon', '# Old Salon')), row, baseState, tally1)
    expect(res1.transitioned).toBe('dropped')
    expect(tally1.dropped).toBe(1)
    expect(updates[0]).toMatchObject({ outcome: 'dropped', dropReason: 'platform_domain' })

    // 2. 3xx redirect to a different registrable domain -> dropped as redirected_domain (no contacts taken!)
    const tally2 = zeroTally()
    const res2 = await stepContactExtractionRead(
      makeCtx(pageOf('https://www.rebranded-salon.de/home', 'Footer: kontakt@rebranded-salon.de')),
      row,
      baseState,
      tally2,
    )
    expect(res2.transitioned).toBe('dropped')
    expect(updates[1]).toMatchObject({ outcome: 'dropped', dropReason: 'redirected_domain' })

    // 3. 3xx redirect to same registrable domain (www variant) -> allowed and extracts contacts
    const tally3 = zeroTally()
    const res3 = await stepContactExtractionRead(
      makeCtx(pageOf('https://www.old-salon.de/home', 'Impressum: kontakt (at) old-salon (dot) de', ['https://www.old-salon.de/impressum'])),
      row,
      baseState,
      tally3,
    )
    expect(res3.transitioned).toBe('extracting')
    const savedState = updates[2]!.workState as unknown as ExtractionWorkState
    expect(savedState.extractedEmails).toEqual(['kontakt@old-salon.de'])
    expect(savedState.pendingUrls[0]).toBe('https://www.old-salon.de/impressum')

    // 4. Contact subpage redirecting off-domain -> ignored (no off-domain email captured)
    const tally4 = zeroTally()
    const res4 = await stepContactExtractionRead(
      makeCtx(pageOf('https://other-agency.com/contact', 'Email: agent@other-agency.com')),
      row,
      savedState,
      tally4,
    )
    expect(res4.transitioned).toBe('extracting')
    const afterSubpage = updates[3]!.workState as unknown as ExtractionWorkState
    expect(afterSubpage.extractedEmails).toEqual(['kontakt@old-salon.de'])

    // 5. web.read limit / forbidden -> halts run and keeps candidate intact (never drops!)
    const limitRes = await stepContactExtractionRead(
      makeCtx(async () => {
        throw new OpenBaseError(402, 'limit', 'Out of credits')
      }),
      row,
      baseState,
      zeroTally(),
    )
    expect(limitRes).toMatchObject({ transitioned: 'halt', haltStatus: 'budget_reached' })

    const forbiddenRes = await stepContactExtractionRead(
      makeCtx(async () => {
        throw new OpenBaseError(403, 'forbidden', 'Web disabled')
      }),
      row,
      baseState,
      zeroTally(),
    )
    expect(forbiddenRes).toMatchObject({ transitioned: 'halt', haltStatus: 'needs_setup' })

    // 6. Transient homepage failure -> retries later (outcome: retry), never drops as no_email
    const retryRes = await stepContactExtractionRead(
      makeCtx(async () => {
        throw new OpenBaseError(503, 'unavailable', 'Upstream timeout')
      }),
      row,
      baseState,
      zeroTally(),
    )
    expect(retryRes).toEqual({ transitioned: 'deferred' })
    expect(updates[4]).toMatchObject({ outcome: 'retry', stage: 'extracting' })
  })

  it('paginates shared format reads in batches <= 100 and surfaces gateway errors', async () => {
    const limits: number[] = []
    const client = {
      list: async (_format: string, q?: { limit?: number; cursor?: string }) => {
        limits.push(q?.limit ?? 0)
        if (!q?.cursor) {
          return {
            items: Array.from({ length: 100 }, (_, i) => ({ ref: `message@1:a:${i}`, format: 'message@1', state: 'testing' })),
            next: 'page-2',
          }
        }
        return {
          items: [{ ref: 'message@1:a:100', format: 'message@1', state: 'scaling' }],
          next: null,
        }
      },
    }
    const items = await listAllFormat(client, 'message@1')
    expect(items).toHaveLength(101)
    expect(limits).toEqual([100, 100])

    const failing = {
      list: async () => {
        throw new OpenBaseError(502, 'unavailable', 'Gateway failed')
      },
    }
    await expect(listAllFormat(failing, 'message@1')).rejects.toThrow('Gateway failed')
  })

  it('selects best page for owner extraction and parses owner AI responses cleanly', () => {
    const best = selectBestPageForOwnerExtraction([
      { url: 'https://salon.de', markdown: 'Welcome' },
      { url: 'https://salon.de/impressum', markdown: 'Inhaberin: Anna Meyer' },
    ])
    expect(best?.url).toBe('https://salon.de/impressum')
    expect(parseOwnerExtraction({ ownerName: 'Anna Meyer', ownerRole: 'Inhaberin', email: 'Anna@Salon.de' })).toEqual({
      ownerName: 'Anna Meyer',
      ownerRole: 'Inhaberin',
      email: 'anna@salon.de',
    })
    expect(parseOwnerExtraction('```json\n{"ownerName":"Jan","ownerRole":null,"email":"invalid"}\n```')).toEqual({
      ownerName: 'Jan',
      ownerRole: null,
      email: null,
    })
    expect(defaultOwnerRole('de')).toBe('Inhaber')
    expect(defaultOwnerRole('pl')).toBe('Właściciel')
    expect(defaultOwnerRole('nb')).toBe('Eier')
    expect(defaultOwnerRole('en')).toBe('Owner')
  })
})

describe('Legacy plan schema upgrade declarations and pause', () => {
  it('declares in-place backfill and removal rules for safe live upgrades and removes all API key fields', () => {
    expect(app.connectors).toContain('http_api')
    expect(app.collections.providerConfig.removed).toEqual(
      expect.arrayContaining(['bouncerApiKey', 'googlePlacesApiKey', 'millionVerifierApiKey', 'apolloApiKey', 'enrichmentApiKey']),
    )
    for (const [colName, col] of Object.entries(app.collections)) {
      for (const fieldName of Object.keys(col.fields)) {
        expect(`${colName}.${fieldName}`).not.toMatch(/ApiKey$/i)
      }
    }

    expect(app.collections.sourcingPlans.unique).toEqual([['marketRef', 'messageRef', 'source']])
    expect(app.collections.sourcingPlans.fields.source).toMatchObject({ type: 'enum' })
    expect(app.collections.sourcingPlans.fields.messageRef).not.toHaveProperty('required', true)

    expect(app.collections.sourcingTally.fields.gatesPassed).toMatchObject({ required: true, backfill: 0 })
    expect(app.collections.sourcingTally.fields.emailsFound).toMatchObject({ required: true, backfill: 0 })
  })

  it('pauses legacy plans without a messageRef, backfills source=apollo, and cancels their daily timer', async () => {
    const updated: Array<{ id: string; patch: Record<string, unknown> }> = []
    const cancelled: Array<{ trigger: string; key: string }> = []
    const ctx = {
      db: {
        collection: () => ({
          update: async (id: string, patch: Record<string, unknown>) => {
            updated.push({ id, patch })
          },
        }),
      },
      timers: {
        cancel: async (args: { trigger: string; key: string }) => {
          cancelled.push(args)
        },
      },
    } as unknown as Ctx

    const wasLegacy = await pauseLegacyPlanIfNeeded(ctx, {
      id: 'legacy-plan-1',
      messageRef: null,
      source: null,
      status: 'active',
    })
    expect(wasLegacy).toBe(true)
    expect(updated).toEqual([{ id: 'legacy-plan-1', patch: { status: 'paused', source: 'apollo' } }])
    expect(cancelled).toEqual([{ trigger: 'dailySourcing', key: 'daily:legacy-plan-1' }])

    // Plans with a messageRef are untouched
    const notLegacy = await pauseLegacyPlanIfNeeded(ctx, {
      id: 'angle-plan-2',
      messageRef: 'message@1:app:msg-1',
      status: 'active',
    })
    expect(notLegacy).toBe(false)
    expect(updated).toHaveLength(1)

    // Only testing/scaling (or null untagged state) are active; draft and stopped are refused
    expect(isActiveAngleState('testing')).toBe(true)
    expect(isActiveAngleState('scaling')).toBe(true)
    expect(isActiveAngleState(null)).toBe(true)
    expect(isActiveAngleState('draft')).toBe(false)
    expect(isActiveAngleState('stopped')).toBe(false)
  })
})

describe('Shared hosting redirect gate and single-call ticks (W3 review #10, #11)', () => {
  it('treats shared hosting suffixes as private suffixes so unrelated tenants never match', () => {
    const required = [
      'github.io',
      'wixsite.com',
      'wix.com',
      'business.site',
      'jimdosite.com',
      'jimdofree.com',
      'webnode.page',
      'squarespace.com',
      'wordpress.com',
      'blogspot.com',
      'netlify.app',
      'vercel.app',
      'pages.dev',
      'myshopify.com',
      'weebly.com',
      'site123.me',
      'strikingly.com',
      'mystrikingly.com',
      'carrd.co',
      'webflow.io',
      'framer.website',
      'framer.app',
      'godaddysites.com',
      'hubspotpagebuilder.com',
      'ueniweb.com',
      'onepage.website',
      'odoo.com',
      'square.site',
      'ionos.de',
      'web.app',
      'firebaseapp.com',
      'herokuapp.com',
      'azurewebsites.net',
      'wpengine.com',
    ]
    for (const suffix of required) {
      expect(SHARED_HOSTING_SUFFIXES).toContain(suffix)
      expect(isSharedHostingDomain(`tenant-a.${suffix}`)).toBe(true)
      expect(registrableDomain(`tenant-a.${suffix}`)).toBe(`tenant-a.${suffix}`)
      expect(isSameBusinessDomain(`tenant-a.${suffix}`, `tenant-a.${suffix}`)).toBe(true)
      expect(isSameBusinessDomain(`tenant-a.${suffix}`, `tenant-b.${suffix}`)).toBe(false)
      expect(isSameBusinessDomain(`tenant-a.${suffix}`, `sub.tenant-a.${suffix}`)).toBe(false)
      expect(isSameBusinessDomain(`tenant-a.${suffix}`, suffix)).toBe(false)
    }

    // Standard multi-part and regular domains still match their own subdomains
    expect(isSameBusinessDomain('salon.de', 'booking.salon.de')).toBe(true)
    expect(isSameBusinessDomain('salon.co.uk', 'shop.salon.co.uk')).toBe(true)
    expect(isSameBusinessDomain('salon.co.uk', 'other.co.uk')).toBe(false)
  })

  it('persists Places initialization phases so each tick makes at most one model call', async () => {
    let aiCalls = 0
    const localitiesCache: Array<Record<string, unknown>> = []
    let budgetVersion = 1
    let seq = 1
    const budgetRow = {
      id: 'mb-init',
      version: 1,
      marketRef: 'market@1:de',
      marketName: 'Germany',
      dailyCapCents: 2000,
      monthlyCapCents: 20000,
      dayKey: '2026-12-02',
      daySpentCents: 0,
      monthKey: '2026-12',
      monthSpentCents: 0,
      periodCounters: { 'day:2026-12-02': 0, 'month:2026-12': 0 },
      bufferDays: 3,
    }
    const ctx = {
      formats: {
        call: async () => ({ status: 'none' }),
      },
      ai: {
        text: async ({ prompt }: { prompt: string }) => {
          aiCalls += 1
          if (prompt.includes('targetCount')) {
            return { text: '', json: { localities: ['Berlin', 'Hamburg'] }, model: 'openbase:fast', usage: { inputTokens: 10, outputTokens: 10 }, costCents: 1 }
          }
          return { text: '', json: { queries: ['Physiotherapie'] }, model: 'openbase:fast', usage: { inputTokens: 10, outputTokens: 10 }, costCents: 1 }
        },
      },
      db: {
        collection: (name: string) => ({
          list: async () => {
            if (name === 'marketBudgets') return [{ ...budgetRow, version: budgetVersion }]
            if (name === 'marketLocalities') return [...localitiesCache]
            return []
          },
          get: async () => null,
          insert: async (data: Record<string, unknown>) => {
            const row = { id: `${name}-${++seq}`, version: 1, ...data }
            if (name === 'marketLocalities') localitiesCache.push(row)
            return row
          },
          update: async (_id: string, patch: Record<string, unknown>) => ({ id: _id, ...patch }),
        }),
        atomic: async (req: { operations: Array<{ op: string; collection: string; patch?: Record<string, unknown> }> }) => {
          const results: Array<{ id: string }> = []
          for (const op of req.operations) {
            if (op.op === 'update' && op.collection === 'marketBudgets') {
              Object.assign(budgetRow, op.patch)
              budgetVersion += 1
              results.push({ id: budgetRow.id })
            } else {
              results.push({ id: `res-${++seq}` })
            }
          }
          return { results }
        },
      },
    } as unknown as Ctx

    const plan = {
      id: 'plan-1',
      marketRef: 'market@1:de',
      marketName: 'Germany',
      messageRef: 'message@1:m1',
      source: 'places',
      placesQueries: [],
      placesLocalities: [],
      placesLocalityCursor: 0,
      placesQueryCursor: 0,
      dailyTarget: 10,
      uncertainEmails: 'skip',
      nextPage: 1,
      status: 'active',
    } as unknown as Plan
    const market = { ref: 'market@1:de', format: 'market@1', state: 'active', name: 'Germany', language: 'de', icpSummary: 'Local clinics' }
    const angle = { ref: 'message@1:m1', format: 'message@1', state: 'testing', name: 'Local angle', hypothesis: 'Save time' }

    // Tick 0: initPlacesRun makes 0 model calls and persists phase=init_queries
    const step0 = await initPlacesRun(ctx, plan, market, angle, 5)
    expect(step0.next).toBe(true)
    expect(aiCalls).toBe(0)
    expect((step0.workingData as { phase?: string }).phase).toBe('init_queries')

    // Tick 1: resolves queries only (1 model call), persists phase=init_localities
    const step1 = await runPlacesStep(ctx, {
      plan,
      market,
      angle,
      runId: 'run-1',
      workingDataRaw: step0.workingData,
      basis: 'legitimate_interest',
      googlePlacesAccountId: 'acc-places',
      millionVerifierAccountId: 'acc-mv',
      lookupsLeft: 10,
      budget: 10,
      goalLeft: 5,
      addedSoFar: 0,
    })
    expect(step1.next).toBe(true)
    expect(aiCalls).toBe(1)
    expect((step1.workingData as { phase?: string; queries?: string[] }).phase).toBe('init_localities')
    expect((step1.workingData as { queries?: string[] }).queries).toEqual(['Physiotherapie'])

    // Tick 2: derives localities only (1 more model call -> 2 total across 2 ticks), transitions to running
    const step2 = await runPlacesStep(ctx, {
      plan,
      market,
      angle,
      runId: 'run-1',
      workingDataRaw: step1.workingData,
      basis: 'legitimate_interest',
      googlePlacesAccountId: 'acc-places',
      millionVerifierAccountId: 'acc-mv',
      lookupsLeft: 10,
      budget: 10,
      goalLeft: 5,
      addedSoFar: 0,
    })
    expect(step2.next).toBe(true)
    expect(aiCalls).toBe(2)
    expect((step2.workingData as { phase?: string; localities?: string[] }).phase).toBe('running')
    expect((step2.workingData as { localities?: string[] }).localities).toEqual(['Berlin', 'Hamburg'])
  })

  it('advances at most one MillionVerifier check per tick even when multiple rows are queued', async () => {
    let mvCalls = 0
    const updates: Array<{ id: string; stage?: string }> = []
    let budgetVersion = 1
    let seq = 1
    const budgetRow = {
      id: 'mb-mv',
      version: 1,
      marketRef: 'market@1:de',
      marketName: 'Germany',
      dailyCapCents: 2000,
      monthlyCapCents: 20000,
      dayKey: '2026-12-02',
      daySpentCents: 0,
      monthKey: '2026-12',
      monthSpentCents: 0,
      periodCounters: { 'day:2026-12-02': 0, 'month:2026-12': 0 },
      bufferDays: 3,
    }

    const ctx = {
      connectors: {
        request: async (req: { url: string }) => {
          expect(req.url).not.toContain('api=')
          mvCalls += 1
          return { status: 200, headers: {}, body: JSON.stringify({ result: 'ok', subresult: 'ok' }) }
        },
      },
      db: {
        collection: (name: string) => ({
          list: async () => (name === 'marketBudgets' ? [{ ...budgetRow, version: budgetVersion }] : []),
          get: async () => null,
          update: async (id: string, patch: Record<string, unknown>) => {
            if (name === 'sourcedPeople') updates.push({ id, stage: patch.stage as string | undefined })
            return { id, ...patch }
          },
        }),
        atomic: async (req: { operations: Array<{ op: string; collection: string; patch?: Record<string, unknown> }> }) => {
          const results: Array<{ id: string }> = []
          for (const op of req.operations) {
            if (op.op === 'update' && op.collection === 'marketBudgets') {
              Object.assign(budgetRow, op.patch)
              budgetVersion += 1
              results.push({ id: budgetRow.id })
            } else {
              results.push({ id: `res-${++seq}` })
            }
          }
          return { results }
        },
      },
    } as unknown as Ctx

    const plan = {
      id: 'plan-1',
      marketRef: 'market@1:de',
      marketName: 'Germany',
      uncertainEmails: 'skip',
    } as unknown as Plan

    const queued = [
      { id: 'p1', email: 'a@one.de', domain: 'one.de', companyName: 'One GmbH', workState: {} },
      { id: 'p2', email: 'b@two.de', domain: 'two.de', companyName: 'Two GmbH', workState: {} },
      { id: 'p3', email: 'c@three.de', domain: 'three.de', companyName: 'Three GmbH', workState: {} },
    ] as unknown as SourcedPersonRecord[]

    const tally = zeroTally()
    const res = await verifyCandidatesForDossier(
      ctx,
      {
        plan,
        runId: 'run-1',
        language: 'de',
        millionVerifierAccountId: 'acc-mv',
        lookupsLeft: 10,
        sourceTag: 'signals_places',
        sourceLabel: 'Google Places',
        tally,
      },
      queued,
    )

    expect(mvCalls).toBe(1)
    expect(res.verifiedCount).toBe(1)
    expect(tally.lookups).toBe(1)
    expect(updates).toEqual([{ id: 'p1', stage: 'dossier' }])
  })

  it('skips adding ~25 major market cities when onlyThesePlaces is true on the plan', async () => {
    let aiCalls = 0
    const ctx = {
      formats: {
        call: async () => ({ status: 'none' }),
      },
      ai: {
        text: async () => {
          aiCalls += 1
          return { text: '', json: { localities: ['Berlin', 'Hamburg', 'Munich'] } }
        },
      },
      db: {
        collection: () => ({
          list: async () => [],
          get: async () => null,
        }),
      },
    } as unknown as Ctx

    const plan = {
      id: 'plan-only-places',
      marketRef: 'market@1:de',
      marketName: 'Germany',
      messageRef: 'message@1:m1',
      source: 'places',
      placesQueries: ['Zahnarzt'],
      placesLocalities: ['Freiburg', 'Tübingen'],
      onlyThesePlaces: true,
      placesLocalityCursor: 0,
      placesQueryCursor: 0,
      dailyTarget: 10,
      uncertainEmails: 'skip',
      nextPage: 1,
      status: 'active',
    } as unknown as Plan
    const market = { ref: 'market@1:de', format: 'market@1', state: 'active', name: 'Germany', language: 'de', icpSummary: 'Local clinics' }
    const angle = { ref: 'message@1:m1', format: 'message@1', state: 'testing', name: 'Local angle', hypothesis: 'Save time' }

    const step0 = await initPlacesRun(ctx, plan, market, angle, 5)
    const step1 = await runPlacesStep(ctx, {
      plan,
      market,
      angle,
      runId: 'run-only',
      workingDataRaw: step0.workingData,
      basis: 'legitimate_interest',
      googlePlacesAccountId: 'acc-places',
      millionVerifierAccountId: 'acc-mv',
      lookupsLeft: 10,
      budget: 10,
      goalLeft: 5,
      addedSoFar: 0,
    })
    expect((step1.workingData as { phase?: string }).phase).toBe('init_localities')

    const step2 = await runPlacesStep(ctx, {
      plan,
      market,
      angle,
      runId: 'run-only',
      workingDataRaw: step1.workingData,
      basis: 'legitimate_interest',
      googlePlacesAccountId: 'acc-places',
      millionVerifierAccountId: 'acc-mv',
      lookupsLeft: 10,
      budget: 10,
      goalLeft: 5,
      addedSoFar: 0,
    })
    expect(aiCalls).toBe(0)
    expect((step2.workingData as { phase?: string }).phase).toBe('running')
    expect((step2.workingData as { effectiveLocalities?: string[] }).effectiveLocalities).toEqual(['Freiburg', 'Tübingen'])
    expect((step2.workingData as { localities?: string[] }).localities).toEqual(['Freiburg', 'Tübingen'])
  })
})
