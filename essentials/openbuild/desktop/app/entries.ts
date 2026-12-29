import type { AppListing, BuildableApp, BuildableSite, Change, Overview, Whole } from "@opencode/gui-plugins/openbase/store"

export type Kind = "app" | "site"

/** An app or a website of the workspace: what is live of it, what is not yet, and who uses it. */
export type Part = {
  key: string
  slug: string
  name: string
  kind: Kind
  app?: BuildableApp
  site?: BuildableSite
  /** Its folder from before chats belonged to the workspace, or the one a chat fetched it into. */
  directory?: string
  live: boolean
  offline: boolean
  /** There is a version to look at. */
  built: boolean
  busy: boolean
  building: boolean
  changes: readonly Change[]
  /** Who uses it, live or not yet. */
  usedBy: readonly string[]
  /** Undefined when an older portal does not say. */
  uses?: readonly string[]
  version?: Overview["parts"][number]["version"]
  unfinished: Overview["parts"][number]["unfinished"]
}

/** What the preview and the publish button are about: one app or website, or all that a chat changed. */
export type Work = { key: string; name: string; whole: Whole; parts: Part[]; app?: BuildableApp; site?: BuildableSite }

export type Status = "offline" | "building" | "new" | "changed" | "live"

export const folderKey = (path: string) => path.replace(/[\\/]+$/, "").replaceAll("\\", "/")

export function sameFolder(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && folderKey(a) === folderKey(b)
}

const NOTHING = { offline: false, busy: false, building: false, changes: [], usedBy: [], unfinished: null }

/** All apps and websites the person may change. What waits to go live comes first, the newest change on top. */
export function partsOf(listing: AppListing | undefined, language?: string): Part[] {
  if (!listing) return []
  const rows = listing.overview?.parts ?? []
  const known = new Map(
    rows.map((part) => {
      const users = rows.filter((other) => other.uses?.some((used) => used.slug === part.slug)).map((other) => other.name)
      return [part.slug, { ...part, uses: part.uses?.map((used) => used.name), usedBy: [...new Set([...part.usedBy, ...users])] }]
    }),
  )
  const of = (single: BuildableApp | BuildableSite, kind: Kind): Part => {
    const more = known.get(single.slug)
    known.delete(single.slug)
    return {
      ...NOTHING,
      ...more,
      key: `${kind}:${single.slug}`,
      slug: single.slug,
      name: single.name,
      kind,
      directory: single.directory,
      live: more?.live ?? single.published,
      built: single.published || single.hasPreview,
    }
  }
  const parts = [
    ...listing.apps.map((app) => ({ ...of(app, "app"), app })),
    ...listing.sites.map((site) => ({ ...of(site, "site"), site })),
    // A website that is offline is in no list of what can be built on.
    ...[...known.values()].map((part) => ({ ...part, key: `${part.kind}:${part.slug}`, built: part.state !== "unbuilt" })),
  ]
  const newest = (part: Part) => part.changes[0]?.at ?? ""
  return parts.sort((a, b) => newest(b).localeCompare(newest(a)) || a.name.localeCompare(b.name, language))
}

export const unpublished = (parts: readonly Part[]) => parts.filter((part) => part.changes.length > 0)

export function statusOf(parts: readonly Part[]): Status {
  const each = new Set(
    parts.map((part): Status => {
      if (part.offline) return "offline"
      if (!part.live) return part.built ? "new" : "building"
      return part.changes.length ? "changed" : "live"
    }),
  )
  // Several that stand differently are, together, something that is not live yet.
  return each.size === 1 ? [...each][0]! : "changed"
}

export function workOn(part: Part): Work {
  return { key: part.key, name: part.name, whole: { part: part.slug }, parts: [part], app: part.app, site: part.site }
}

const together = (key: string, whole: Whole, parts: Part[], name = parts.map((part) => part.name).join(", ")): Work => ({ key, name, whole, parts })

/** Several at once, as the overview publishes them. */
export const workOnAll = (parts: Part[]): Work => (parts.length === 1 ? workOn(parts[0]!) : together("parts", { parts: parts.map((part) => part.slug) }, parts))

export type Chat = { id?: string; directory?: string }

/** What a chat changed. While that is nothing, a chat in the folder of an app, website or group still shows that one. */
export function workOf(listing: AppListing | undefined, parts: readonly Part[], chat: Chat): Work | undefined {
  if (!listing) return undefined
  const known = listing.overview?.chats.find((one) => one.key === chat.id)
  const named = (slugs: readonly string[]) => parts.filter((part) => slugs.includes(part.slug))
  if (known) {
    const changed = named(known.parts.filter((part) => part.changed).map((part) => part.slug))
    if (changed.length > 1) return together(`chat:${known.key}`, { parts: changed.map((part) => part.slug) }, changed)
    if (changed[0]) return workOn(changed[0])
  }
  const own = parts.find((part) => sameFolder(part.directory, chat.directory))
  if (own) return workOn(own)
  const bundle = listing.bundles.find((one) => sameFolder(one.directory, chat.directory))
  return bundle && together(`bundle:${bundle.id}`, { bundle: bundle.id }, named(bundle.parts.filter((part) => part.change).map((part) => part.slug)), bundle.name)
}

/** What opens in a test environment. */
export type Tryable = { key: string; whole: Whole; parts: { slug: string; name: string }[] }

/** A single website that calls no app is not tried this way: its preview shows the workspace's live data (ADR 0123, ADR 0136). */
export function tryableOf(work: Work | undefined): Tryable | undefined {
  return work && (!work.site || work.site.callsApps) ? { key: work.key, whole: work.whole, parts: work.parts } : undefined
}
