import {
  failureFromConnectorError,
  PLACES_ORIGIN,
  PLACES_PURPOSE,
  providerFailureFromHttp,
  type ConnectorHttp,
  type ProviderFailure,
} from '../providers'

export { PLACES_ORIGIN, PLACES_PURPOSE }
export const PLACES_SEARCH_URL = `${PLACES_ORIGIN}/v1/places:searchText`

export const PLACES_PAGE_SIZE = 20
export const PLACES_MAX_PAGES_PER_QUERY = 3
export const PLACES_MAX_RESULTS_PER_QUERY = PLACES_PAGE_SIZE * PLACES_MAX_PAGES_PER_QUERY
export const PLACES_TIMEOUT_MS = 15_000

export const PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.websiteUri',
  'places.formattedAddress',
  'places.internationalPhoneNumber',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.primaryType',
  'places.primaryTypeDisplayName',
  'places.types',
  'nextPageToken',
].join(',')

export type NormalizedPlace = {
  placeId: string
  name: string
  websiteUri: string | null
  formattedAddress: string | null
  phone: string | null
  rating: number | null
  userRatingCount: number | null
  businessStatus: string | null
  primaryType: string | null
  placeTypes: string[]
}

export type PlacesPageResult =
  | { ok: true; places: NormalizedPlace[]; nextPageToken: string | null }
  | ProviderFailure

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringArrayOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
}

/** Parses one Google Places Text Search (New) JSON page into normalized places. */
export function parsePlacesPage(rawBody: string): { places: NormalizedPlace[]; nextPageToken: string | null } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return null
  }
  const root = recordOf(parsed)
  const rawPlaces = Array.isArray(root.places) ? root.places : []
  const places: NormalizedPlace[] = []
  for (const item of rawPlaces) {
    const p = recordOf(item)
    const placeId = textOf(p.id)
    const name = textOf(recordOf(p.displayName).text)
    if (!placeId || !name) continue
    const primaryTypeDisplay = textOf(recordOf(p.primaryTypeDisplayName).text)
    const primaryTypeCode = textOf(p.primaryType)
    const types = stringArrayOf(p.types)
    const placeTypes = [...new Set([...(primaryTypeCode ? [primaryTypeCode] : []), ...types])]
    places.push({
      placeId,
      name,
      websiteUri: textOf(p.websiteUri),
      formattedAddress: textOf(p.formattedAddress),
      phone: textOf(p.internationalPhoneNumber),
      rating: numberOf(p.rating),
      userRatingCount: numberOf(p.userRatingCount),
      businessStatus: textOf(p.businessStatus),
      primaryType: primaryTypeDisplay ?? primaryTypeCode,
      placeTypes,
    })
  }
  return { places, nextPageToken: textOf(root.nextPageToken) }
}

/**
 * Fetches ONE Google Places Text Search (New) page (at most 20 results).
 * The OS injects the `X-Goog-Api-Key` header from the granted `http_api` connection.
 */
export async function searchPlacesPage(
  connectors: ConnectorHttp,
  accountId: string,
  input: {
    query: string
    locality: string
    languageCode: string
    pageToken?: string | null
    pageSize?: number
  },
): Promise<PlacesPageResult> {
  const pageSize = Math.min(Math.max(Math.trunc(input.pageSize ?? PLACES_PAGE_SIZE), 1), PLACES_PAGE_SIZE)
  const body: Record<string, unknown> = {
    textQuery: `${input.query.trim()} in ${input.locality.trim()}`,
    languageCode: input.languageCode.trim() || 'en',
    pageSize,
    ...(input.pageToken ? { pageToken: input.pageToken } : {}),
  }

  let res: { status: number; headers: Record<string, string>; body: string }
  try {
    res = await connectors.request({
      connector: 'http_api',
      account: accountId,
      method: 'POST',
      url: PLACES_SEARCH_URL,
      headers: {
        'content-type': 'application/json',
        'X-Goog-FieldMask': PLACES_FIELD_MASK,
      },
      body: JSON.stringify(body),
      timeoutMs: PLACES_TIMEOUT_MS,
    })
  } catch (err) {
    return failureFromConnectorError(err)
  }

  // ctx.connectors.request does not follow redirects; treat 3xx as unavailable for retry.
  if (res.status >= 300 && res.status < 400) {
    return { ok: false, reason: 'unavailable', status: res.status }
  }
  if (res.status < 200 || res.status >= 300) {
    return providerFailureFromHttp(res.status, res.body)
  }

  const parsed = parsePlacesPage(res.body)
  if (!parsed) return { ok: false, reason: 'unavailable', status: res.status }
  return { ok: true, places: parsed.places.slice(0, PLACES_PAGE_SIZE), nextPageToken: parsed.nextPageToken }
}
