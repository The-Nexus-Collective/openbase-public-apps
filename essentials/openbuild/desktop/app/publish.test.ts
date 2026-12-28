import { describe, expect, test } from "bun:test"
import type { Release, Review } from "@opencode/gui-plugins/openbase/store"
import { canTakeBack, confirmation, publishState } from "./publish"

type Part = Review["parts"][number]
const part = (slug: string, more: Partial<Part> = {}): Part => ({
  slug, name: slug, kind: "app", state: "new", deploymentId: `d-${slug}`, ok: true, reasons: [], kinds: [], design: null, site: null, ...more,
})
const review = (parts: Part[], more: Partial<Review> = {}): Review => ({
  ready: true, busy: false, parts, calls: [], releases: [], viewer: { isAdmin: true, mayPublish: true }, ...more,
})
const release = (more: Partial<Release> = {}): Release => ({
  id: "r", kind: "publish", at: "2026-12-28T10:00:00Z", by: "", undoneById: null, parts: [{ slug: "a", name: "a", from: "d0", first: false, current: true, needsAdmin: true }], ...more,
})
const design = { version: 2, hash: "h", status: "ready" as const, summary: "", rules: [], scenarios: [], decisions: [], sharing: { gives: [], uses: [] } }

describe("publishing", () => {
  test("the state names what the person can do", () => {
    expect(publishState(review([part("a")]))).toBe("ready")
    expect(publishState(review([part("a")], { busy: true }))).toBe("working")
    expect(publishState(review([part("a")], { ready: false }))).toBe("checking")
    expect(publishState(review([part("a", { state: "unbuilt", deploymentId: null })]))).toBe("checking")
    expect(publishState(review([part("a", { state: "current" })]))).toBe("live")
  })

  test("something without a part has nothing to publish and is not live", () => {
    expect(publishState(review([]))).toBe("checking")
  })

  test("the person confirms the builds, designs and calls they read, and nothing that is live already", () => {
    const calls = [{ key: "k", caller: "Shop", what: "Reserve", holder: "Stock" }]
    expect(confirmation(review([part("a", { design }), part("s", { kind: "site" }), part("old", { state: "current" })], { calls }))).toEqual({
      parts: [{ slug: "a", deploymentId: "d-a", design: { version: 2, hash: "h" } }, { slug: "s", deploymentId: "d-s" }],
      calls: ["k"],
    })
  })

  test("a release goes back once, and only while it still runs", () => {
    const [ran] = release().parts
    expect(canTakeBack(release(), true)).toBe(true)
    expect(canTakeBack(release({ undoneById: "r2" }), true)).toBe(false)
    expect(canTakeBack(release({ kind: "rollback" }), true)).toBe(false)
    expect(canTakeBack(release({ parts: [{ ...ran!, current: false }] }), true)).toBe(false)
    expect(canTakeBack(release({ mayTakeBack: false }), true)).toBe(false)
  })

  test("a member takes back only what they may switch", () => {
    const [ran] = release().parts
    expect(canTakeBack(release(), false)).toBe(false)
    expect(canTakeBack(release({ parts: [{ ...ran!, needsAdmin: false }] }), false)).toBe(true)
  })
})
