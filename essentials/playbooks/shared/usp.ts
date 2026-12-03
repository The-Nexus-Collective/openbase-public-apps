import type { CompetitorProfileData, ProductProfileData, ProductProfileSource } from '../openbase.app'

export const PROFILE_GROUNDING_VERSION = 2
export const MAX_USP_COMPETITORS = 8

export function resolveProductProfileSource(product: {
  profileSource?: ProductProfileSource | null
  groundingVersion?: number | null
  profileStructured?: ProductProfileData | null
} | null | undefined): ProductProfileSource | null {
  if (!product) return null
  if (product.profileSource === 'team' || product.profileStructured?.profileSource === 'team') return 'team'
  if (product.profileSource === 'website' || product.profileStructured?.profileSource === 'website') return 'website'
  const version = typeof product.groundingVersion === 'number' ? product.groundingVersion : (product.profileStructured?.groundingVersion ?? 0)
  return version >= PROFILE_GROUNDING_VERSION ? 'website' : null
}

/**
 * True only for website-researched product profiles that satisfy the current verbatim-excerpt grounding format.
 * Team-entered profiles (profileSource: 'team') are never treated as website-verified.
 */
export function isProductProfileGroundingCurrent(
  groundingVersion: number | null | undefined,
  profileStructured?: ProductProfileData | null,
  profileSource?: ProductProfileSource | null,
): boolean {
  if (profileSource === 'team' || profileStructured?.profileSource === 'team') return false
  const version = typeof groundingVersion === 'number' ? groundingVersion : (profileStructured?.groundingVersion ?? 0)
  return version >= PROFILE_GROUNDING_VERSION
}

/**
 * True when a product has a ready profile that downstream briefings and prompts may use:
 * either a website-verified profile at the current grounding version, or an explicitly team-provided profile.
 */
export function isProductProfileUsable(product: {
  profile?: string | null
  profileStatus?: string | null
  profileSource?: ProductProfileSource | null
  groundingVersion?: number | null
  profileStructured?: ProductProfileData | null
} | null | undefined): boolean {
  if (!product || product.profileStatus !== 'ready' || !product.profile?.trim()) return false
  if (resolveProductProfileSource(product) === 'team') return true
  return isProductProfileGroundingCurrent(product.groundingVersion, product.profileStructured, product.profileSource)
}

export function isCompetitorProfileGroundingCurrent(profile: CompetitorProfileData | null | undefined): boolean {
  if (!profile) return false
  return typeof profile.groundingVersion === 'number' && profile.groundingVersion >= PROFILE_GROUNDING_VERSION
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= code + ((i & 0xff) << 1)
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

export type UspProductInput = {
  id: string
  website: string
  profile?: string | null
  profileStatus?: string | null
  profileSource?: ProductProfileSource | null
  profileUpdatedAt?: string | null
  groundingVersion?: number | null
  profileStructured?: ProductProfileData | null
}

export type UspCompetitorInput = {
  id: string
  name: string
  domain: string
  createdAt?: string | null
  researchedAt?: string | null
  profile?: CompetitorProfileData | null
}

/**
 * Canonical ordered selection of up to 8 confirmed competitors used both when building a USP matrix
 * and when computing or verifying its freshness signature. Ordered deterministically by createdAt asc, then id asc.
 */
export function selectUspCompetitors<T extends UspCompetitorInput>(confirmedCompetitors: readonly T[]): T[] {
  return [...confirmedCompetitors]
    .sort((a, b) => {
      const ca = a.createdAt ?? ''
      const cb = b.createdAt ?? ''
      return ca.localeCompare(cb) || a.id.localeCompare(b.id)
    })
    .slice(0, MAX_USP_COMPETITORS)
}

/**
 * Computes a deterministic signature over the product and confirmed competitors that a USP matrix was built from.
 * Returns null when there are no confirmed competitors.
 */
export function computeUspInputSignature(
  product: UspProductInput | null | undefined,
  confirmedCompetitors: readonly UspCompetitorInput[],
): string | null {
  const selected = selectUspCompetitors(confirmedCompetitors)
  if (selected.length === 0) return null
  const profileSource = resolveProductProfileSource(product)
  const productWebsiteGrounded = Boolean(
    product &&
      product.profileStatus === 'ready' &&
      isProductProfileGroundingCurrent(product.groundingVersion, product.profileStructured, product.profileSource),
  )
  const productTeamReady = Boolean(product && product.profileStatus === 'ready' && profileSource === 'team')
  const productStateTag = productWebsiteGrounded
    ? `website|${product!.profileUpdatedAt ?? 'ready'}|g${PROFILE_GROUNDING_VERSION}`
    : productTeamReady
      ? `team|${product!.profileUpdatedAt ?? 'ready'}`
      : 'unready|g0'
  const productPart = product ? `${product.id}|${product.website.trim().toLowerCase()}|${productStateTag}` : 'none'
  const compParts = selected.map((c) => {
    const grounded = isCompetitorProfileGroundingCurrent(c.profile)
    const profileHash = grounded ? fnv1aHex(canonicalJson(c.profile)) : 'ungrounded'
    return `${c.id}|${c.name.trim()}|${c.domain.trim().toLowerCase()}|${c.researchedAt ?? 'none'}|${profileHash}`
  })
  const canonical = `${productPart}::${compParts.join(';')}`
  return `usp:v1:${fnv1aHex(canonical)}`
}

export function isUspMatrixFresh(
  uspMatrix: string | null | undefined,
  storedSignature: string | null | undefined,
  product: UspProductInput | null | undefined,
  confirmedCompetitors: readonly UspCompetitorInput[],
): boolean {
  if (!uspMatrix?.trim() || !storedSignature) return false
  const current = computeUspInputSignature(product, confirmedCompetitors)
  return current !== null && storedSignature === current
}
