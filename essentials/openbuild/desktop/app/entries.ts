import type { AppListing, BuildableApp, BuildableBundle, BuildableSite } from "@opencode/gui-plugins/openbase/store"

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

export type Entries = { building: AppEntry[]; published: AppEntry[]; sites: AppEntry[] }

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
 * With bundles, apps and websites are one list, and what belongs to a bundle shows there alone. A part the bundle only
 * uses keeps its own row, because it is changed there. Without them, websites stay a list of their own.
 */
export function arrange(listing: AppListing | undefined): Entries {
  if (!listing) return { building: [], published: [], sites: [] }
  const bundles = listing.bundlesAvailable ? (listing.bundles ?? []) : []
  const inside = new Set(bundles.flatMap((bundle) => bundle.parts.filter((part) => part.change).map((part) => part.slug)))
  const folderOf = new Map([...listing.apps, ...listing.sites].map((single) => [single.slug, single.directory]))

  const drafts = listing.drafts.map((draft): AppEntry => ({ key: `draft:${draft.directory}`, name: draft.name, directory: draft.directory, folders: only(draft.directory) }))
  const groups = bundles.map((bundle): AppEntry => ({
    key: `bundle:${bundle.id}`,
    name: bundle.name,
    bundle,
    directory: bundle.directory,
    folders: [bundle.directory, ...bundle.parts.filter((part) => part.change).map((part) => folderOf.get(part.slug))].filter((dir) => dir !== undefined),
  }))
  const apps = listing.apps
    .filter((app) => !inside.has(app.slug))
    .map((app): AppEntry => ({ key: `app:${app.slug}`, name: app.name, app, directory: app.directory, folders: only(app.directory) }))
  const sites = listing.sites
    .filter((site) => !inside.has(site.slug))
    .map((site): AppEntry => ({ key: `site:${site.slug}`, name: site.name, site, directory: site.directory, folders: only(site.directory) }))

  const together = [...groups, ...apps, ...(listing.bundlesAvailable ? sites : [])]
  const live = (entry: AppEntry) => entryStatus(entry) === "live"
  return {
    building: [...drafts, ...together.filter((entry) => !live(entry))],
    published: together.filter(live),
    sites: listing.bundlesAvailable ? [] : sites,
  }
}

/** What the person may still take into a bundle, or combine with a single app or website. */
export function joinable(listing: AppListing | undefined, inside: readonly string[]): { slug: string; name: string; kind: "app" | "site" }[] {
  if (!listing) return []
  const taken = new Set(inside)
  return [
    ...listing.apps.map((app) => ({ slug: app.slug, name: app.name, kind: "app" as const })),
    ...listing.sites.filter((site) => site.canChange).map((site) => ({ slug: site.slug, name: site.name, kind: "site" as const })),
  ].filter((single) => !taken.has(single.slug))
}
