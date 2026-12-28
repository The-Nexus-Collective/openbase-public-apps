import type { AppListing, BuildableApp, BuildableBundle, BuildableSite, BundlePart, Whole } from "@opencode/gui-plugins/openbase/store"

/** What the sidebar lists: an app, a website, several of them under one name, or a new folder before its first message. */
export type AppEntry = {
  key: string
  name: string
  app?: BuildableApp
  site?: BuildableSite
  bundle?: BuildableBundle
  directory?: string
  /** Every folder whose chats are this entry's. A bundle keeps the chats its parts had on their own. */
  folders: string[]
}

export type AppStatus = "live" | "preview" | "new"

export type Entries = { building: AppEntry[]; published: AppEntry[] }

/** A website that has not moved out of OpenWebsite yet (ADR 0126). It goes live there. */
export const heldByOpenWebsite = (site: Pick<BuildableSite, "managePath">) => site.managePath.startsWith("/apps/openwebsite/")

/** What the person publishes when they publish this entry. */
export function wholeOf(entry: AppEntry | undefined): Whole | undefined {
  if (entry?.bundle) return { bundle: entry.bundle.id }
  if (entry?.app) return { part: entry.app.slug }
  return entry?.site && !heldByOpenWebsite(entry.site) ? { part: entry.site.slug } : undefined
}

/** What opens in a test environment. `change` tells the parts built here from those only used. */
export type Tryable = { key: string; whole: Whole; parts: { slug: string; name: string; change: boolean }[] }

/** A single website is not tried this way: its preview shows the workspace's live data (ADR 0123). */
export function tryableOf(entry: AppEntry | undefined): Tryable | undefined {
  if (entry?.bundle) return { key: entry.key, whole: { bundle: entry.bundle.id }, parts: [...entry.bundle.parts] }
  if (entry?.app) return { key: entry.key, whole: { part: entry.app.slug }, parts: [{ slug: entry.app.slug, name: entry.app.name, change: true }] }
  return undefined
}

export function entryStatus(entry: AppEntry | undefined): AppStatus {
  if (entry?.bundle) {
    const own = entry.bundle.parts.filter((part) => part.change)
    if (!own.length) return "new"
    return own.every((part) => part.live) ? "live" : "preview"
  }
  const single = entry?.app ?? entry?.site
  if (single?.published) return "live"
  return single?.hasPreview ? "preview" : "new"
}

const only = (directory: string | undefined) => (directory ? [directory] : [])

/**
 * Apps and websites are one list. What is built in one bundle and used nowhere else shows there alone. A part a bundle
 * only uses, or that several share, belongs to none of them and keeps its own row.
 */
export function arrange(listing: AppListing | undefined): Entries {
  if (!listing) return { building: [], published: [] }
  const { bundles } = listing
  const uses = new Map<string, number>()
  for (const part of bundles.flatMap((bundle) => bundle.parts)) uses.set(part.slug, (uses.get(part.slug) ?? 0) + 1)
  const onlyHere = (part: BundlePart) => part.change && uses.get(part.slug) === 1
  const inside = new Set(bundles.flatMap((bundle) => bundle.parts.filter(onlyHere).map((part) => part.slug)))
  const folderOf = new Map([...listing.apps, ...listing.sites].map((single) => [single.slug, single.directory]))

  const drafts = listing.drafts.map((draft): AppEntry => ({ key: `draft:${draft.directory}`, name: draft.name, directory: draft.directory, folders: only(draft.directory) }))
  const groups = bundles.map((bundle): AppEntry => ({
    key: `bundle:${bundle.id}`,
    name: bundle.name,
    bundle,
    directory: bundle.directory,
    folders: [bundle.directory, ...bundle.parts.filter(onlyHere).map((part) => folderOf.get(part.slug))].filter((dir) => dir !== undefined),
  }))
  const apps = listing.apps
    .filter((app) => !inside.has(app.slug))
    .map((app): AppEntry => ({ key: `app:${app.slug}`, name: app.name, app, directory: app.directory, folders: only(app.directory) }))
  const sites = listing.sites
    .filter((site) => !inside.has(site.slug))
    .map((site): AppEntry => ({ key: `site:${site.slug}`, name: site.name, site, directory: site.directory, folders: only(site.directory) }))

  const built = [...groups, ...apps, ...sites]
  const live = (entry: AppEntry) => entryStatus(entry) === "live"
  return {
    building: [...drafts, ...built.filter((entry) => !live(entry))],
    published: built.filter(live),
  }
}

export type Joinable = { slug: string; name: string; kind: "app" | "site"; build: boolean; use: boolean }

/** What the person may still take into a bundle, or combine with a single app or website, and how: to build on here, or only to use. */
export function joinable(listing: AppListing | undefined, inside: readonly string[]): Joinable[] {
  if (!listing) return []
  const taken = new Set(inside)
  const usable = new Set(listing.usable.map((app) => app.slug))
  const own = [
    ...listing.apps.map((app) => ({ slug: app.slug, name: app.name, kind: "app" as const, build: true, use: usable.has(app.slug) })),
    ...listing.sites.filter((site) => site.canChange).map((site) => ({ slug: site.slug, name: site.name, kind: "site" as const, build: true, use: false })),
  ]
  const built = new Set(own.map((single) => single.slug))
  const others = listing.usable.filter((app) => !built.has(app.slug)).map((app) => ({ ...app, kind: "app" as const, build: false, use: true }))
  return [...own, ...others].filter((single) => !taken.has(single.slug))
}
