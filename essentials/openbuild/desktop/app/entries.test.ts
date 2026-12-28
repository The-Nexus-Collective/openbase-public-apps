import { describe, expect, test } from "bun:test"
import type { AppListing } from "@opencode/gui-plugins/openbase/store"
import { arrange, entryStatus, joinable, tryableOf, wholeOf, type AppEntry } from "./entries"

const app = (slug: string, more: Partial<AppListing["apps"][number]> = {}) => ({
  slug, name: slug, description: null, color: "blue" as const, iconImage: null, published: false, hasPreview: true, canRename: true, managePath: `/apps/${slug}`, ...more,
})
const site = (slug: string, more: Partial<AppListing["sites"][number]> = {}) => ({
  slug, siteId: slug, name: slug, canChange: true, published: false, hasPreview: true, previewUrl: null, liveUrl: null, managePath: `/apps/manage/${slug}`, ...more,
})
const part = (slug: string, more: Partial<AppListing["bundles"][number]["parts"][number]> = {}) => ({
  slug, name: slug, kind: "app" as const, live: false, change: true, allow: false, ...more,
})
const listing = (more: Partial<AppListing>): AppListing => ({ build: { canStart: true, reason: null }, apps: [], sites: [], drafts: [], bundles: [], usable: [], ...more })
const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key)

describe("the sidebar's list", () => {
  test("everything is one list, new folders first", () => {
    const { building, published } = arrange(
      listing({ drafts: [{ directory: "/w/new", name: "New" }], apps: [app("a")], sites: [site("s", { published: true })] }),
    )
    expect([keys(building), keys(published)]).toEqual([["draft:/w/new", "app:a"], ["site:s"]])
  })

  test("a part shows in its bundle alone, unless the bundle only uses it", () => {
    const bundles = [{ id: "x", name: "Orders", parts: [part("a"), part("b", { change: false })] }]
    const { building } = arrange(listing({ bundles, apps: [app("a"), app("b")] }))
    expect(keys(building)).toEqual(["bundle:x", "app:b"])
  })

  test("what several bundles share belongs to none of them", () => {
    const bundles = [
      { id: "x", name: "Shop", parts: [part("a"), part("crm")] },
      { id: "y", name: "Events", parts: [part("crm", { change: false })] },
    ]
    const { building } = arrange(listing({ bundles, apps: [app("a", { directory: "/w/a" }), app("crm", { directory: "/w/crm" })] }))
    expect(building.map((entry) => [entry.key, entry.folders])).toEqual([
      ["bundle:x", ["/w/a"]],
      ["bundle:y", []],
      ["app:crm", ["/w/crm"]],
    ])
  })

  test("a bundle keeps the folders its parts had before", () => {
    const bundles = [{ id: "x", name: "Orders", directory: "/w/orders", parts: [part("a"), part("s", { kind: "site" })] }]
    const { building } = arrange(listing({ bundles, apps: [app("a", { directory: "/w/a" })], sites: [site("s")] }))
    expect(building[0]!.folders).toEqual(["/w/orders", "/w/a"])
  })

  test("a bundle is live once every part of its own is", () => {
    const status = (parts: ReturnType<typeof part>[]) => entryStatus({ key: "", name: "", folders: [], bundle: { id: "x", name: "", parts } })
    expect(status([part("a", { live: true }), part("b")])).toBe("preview")
    expect(status([part("a", { live: true }), part("b", { change: false })])).toBe("live")
    expect(status([])).toBe("new")
  })

  test("only what the person may change and is not in yet can join", () => {
    const list = listing({ apps: [app("a"), app("b")], sites: [site("s"), site("theirs", { canChange: false })] })
    expect(joinable(list, ["a"]).map((single) => single.slug)).toEqual(["b", "s"])
  })

  test("an own app can be built on or used, an installed one only used", () => {
    const usable = [{ slug: "crm", name: "CRM" }, { slug: "a", name: "a" }]
    const list = listing({ apps: [app("a"), app("silent")], sites: [site("s")], usable })
    expect(joinable(list, []).map(({ slug, build, use }) => [slug, build, use])).toEqual([
      ["a", true, true],
      ["silent", true, false],
      ["s", true, false],
      ["crm", false, true],
    ])
  })
})

describe("what is tried and published", () => {
  const bundle = { id: "x", name: "Shop", parts: [part("a"), part("s", { kind: "site" })] }
  const entry = (more: Partial<AppEntry>): AppEntry => ({ key: "k", name: "n", folders: [], ...more })

  test("a bundle, an app and a website are each published as a whole", () => {
    expect(wholeOf(entry({ bundle }))).toEqual({ bundle: "x" })
    expect(wholeOf(entry({ app: app("a") }))).toEqual({ part: "a" })
    expect(wholeOf(entry({ site: site("s") }))).toEqual({ part: "s" })
  })

  test("a website OpenWebsite still holds goes live there, and a new folder not at all", () => {
    expect(wholeOf(entry({ site: site("s", { managePath: "/apps/openwebsite/sites/1" }) }))).toBeUndefined()
    expect(wholeOf(entry({}))).toBeUndefined()
  })

  test("apps and bundles open in a test environment, a single website shows its live data", () => {
    expect(tryableOf(entry({ bundle }))?.parts.map((item) => item.slug)).toEqual(["a", "s"])
    expect(tryableOf(entry({ app: app("a") }))).toEqual({ key: "k", whole: { part: "a" }, parts: [{ slug: "a", name: "a", change: true }] })
    expect(tryableOf(entry({ site: site("s") }))).toBeUndefined()
  })
})
