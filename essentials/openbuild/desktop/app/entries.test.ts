import { describe, expect, test } from "bun:test"
import type { AppListing } from "@opencode/gui-plugins/openbase/store"
import { arrange, entryStatus, joinable } from "./entries"

const app = (slug: string, more: Partial<AppListing["apps"][number]> = {}) => ({
  slug, name: slug, description: null, color: "blue" as const, iconImage: null, published: false, hasPreview: true, canRename: true, managePath: `/apps/${slug}`, ...more,
})
const site = (slug: string, more: Partial<AppListing["sites"][number]> = {}) => ({
  slug, siteId: slug, name: slug, canChange: true, published: false, hasPreview: true, previewUrl: null, liveUrl: null, managePath: `/apps/manage/${slug}`, ...more,
})
const part = (slug: string, more: Partial<NonNullable<AppListing["bundles"]>[number]["parts"][number]> = {}) => ({
  slug, name: slug, kind: "app" as const, live: false, change: true, allow: false, ...more,
})
const listing = (more: Partial<AppListing>): AppListing => ({ build: { canStart: true, reason: null }, apps: [], sites: [], drafts: [], ...more })
const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key)

describe("the sidebar's list", () => {
  test("a portal without bundles keeps websites in a list of their own", () => {
    const { building, published, sites } = arrange(listing({ apps: [app("a"), app("b", { published: true })], sites: [site("s")] }))
    expect([keys(building), keys(published), keys(sites)]).toEqual([["app:a"], ["app:b"], ["site:s"]])
  })

  test("with bundles everything is one list, new folders first", () => {
    const { building, published, sites } = arrange(
      listing({ bundlesAvailable: true, bundles: [], drafts: [{ directory: "/w/new", name: "New" }], apps: [app("a")], sites: [site("s", { published: true })] }),
    )
    expect([keys(building), keys(published), keys(sites)]).toEqual([["draft:/w/new", "app:a"], ["site:s"], []])
  })

  test("a part shows in its bundle alone, unless the bundle only uses it", () => {
    const bundles = [{ id: "x", name: "Orders", parts: [part("a"), part("b", { change: false })] }]
    const { building } = arrange(listing({ bundlesAvailable: true, bundles, apps: [app("a"), app("b")] }))
    expect(keys(building)).toEqual(["bundle:x", "app:b"])
  })

  test("a bundle keeps the folders its parts had before", () => {
    const bundles = [{ id: "x", name: "Orders", directory: "/w/orders", parts: [part("a"), part("s", { kind: "site" })] }]
    const { building } = arrange(listing({ bundlesAvailable: true, bundles, apps: [app("a", { directory: "/w/a" })], sites: [site("s")] }))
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
})
