import { afterEach, describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { Trial } from "@opencode/gui-plugins/openbase/store"
import type { Tryable } from "./entries"
import { createTrial } from "./trial"

const bundle = (id: string, slugs: string[]): Tryable => ({
  key: `bundle:${id}`,
  whole: { bundle: id },
  parts: slugs.map((slug) => ({ slug, name: slug.toUpperCase(), change: true })),
})
const result = (n: number, expiresAt = Date.now() + 3_600_000): Trial => ({
  sandbox: { id: `s${n}`, expiresAt: new Date(expiresAt).toISOString() },
  parts: [
    { slug: "stock", kind: "app", commit: "c", links: { admin: `stock-admin-${n}`, employee: `stock-employee-${n}` } },
    { slug: "shop", kind: "site", commit: "c", links: { visitor: `shop-visitor-${n}` } },
  ],
  leftOut: [],
})
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

const roots: (() => void)[] = []
afterEach(() => roots.splice(0).forEach((dispose) => dispose()))

function setup(first: Tryable | undefined, answer: (n: number) => Trial | Error, built = true) {
  return createRoot((dispose) => {
    roots.push(dispose)
    const [current, setCurrent] = createSignal(first)
    const [shown, setShown] = createSignal(true)
    const log = { runs: 0, failures: 0, asked: [] as unknown[] }
    const trial = createTrial({
      target: current,
      tenant: () => "t",
      shown,
      built: () => built,
      run: async (_tenant, whole) => {
        log.asked.push(whole)
        const next = answer(++log.runs)
        if (next instanceof Error) throw next
        return next
      },
      fail: () => void log.failures++,
    })
    return { trial, setCurrent, setShown, log }
  })
}

describe("the preview in a test environment", () => {
  test("an app opens as an admin and a website as its visitor, in the same environment", async () => {
    const { trial, log } = setup(bundle("x", ["stock", "shop"]), result)
    await settle()
    expect(trial.url()).toBe("stock-admin-1")
    trial.pickPart("shop")
    expect(trial.url()).toBe("shop-visitor-1")
    trial.pickPart("stock")
    trial.pickPerson("employee")
    expect(trial.url()).toBe("stock-employee-1")
    expect(log.runs).toBe(1)
  })

  test("a finished turn opens the newest builds, on the part the person was on", async () => {
    const { trial } = setup(bundle("x", ["stock", "shop"]), result)
    await settle()
    trial.pickPart("shop")
    trial.outdate()
    await settle()
    expect(trial.url()).toBe("shop-visitor-2")
  })

  test("a turn that ends while the preview is closed starts nothing", async () => {
    const { trial, setShown, log } = setup(bundle("x", ["stock"]), result)
    await settle()
    setShown(false)
    trial.outdate()
    await settle()
    expect([log.runs, trial.state()]).toEqual([1, "off"])
  })

  test("a preview opened after such a turn starts with the newest builds", async () => {
    const { trial, setShown } = setup(bundle("x", ["stock"]), result)
    await settle()
    setShown(false)
    trial.outdate()
    setShown(true)
    await settle()
    expect(trial.url()).toBe("stock-admin-2")
  })

  test("the first part of something new opens on its own", async () => {
    const { trial, setCurrent, log } = setup(bundle("x", []), result)
    await settle()
    expect([log.runs, trial.state()]).toEqual([0, "none"])
    setCurrent(bundle("x", ["stock"]))
    await settle()
    expect(trial.state()).toBe("open")
  })

  test("an environment that ended is replaced when the person comes back", async () => {
    const { trial, log } = setup(bundle("x", ["stock"]), (n) => result(n, n === 1 ? Date.now() + 20 : undefined))
    await settle()
    const now = Date.now
    Date.now = () => now() + 60_000
    trial.renew()
    Date.now = now
    await settle()
    expect(log.runs).toBeGreaterThan(1)
    expect(trial.url()).toBe(`stock-admin-${log.runs}`)
  })

  test("a failed restart keeps the environment that still runs", async () => {
    const { trial, log } = setup(bundle("x", ["stock"]), (n) => (n === 1 ? result(1) : new Error("no")))
    await settle()
    await trial.start()
    expect([trial.url(), log.failures]).toEqual(["stock-admin-1", 1])
  })

  test("parts without a build are not a failure", async () => {
    const answer = () => new Error("no part has a build yet")
    const waiting = setup(bundle("x", ["stock"]), answer, false)
    const broken = setup(bundle("x", ["stock"]), answer, true)
    await settle()
    expect([waiting.trial.state(), broken.trial.state()]).toEqual(["none", "failed"])
  })

  test("an answer for a bundle the person left is dropped", async () => {
    const { trial, setCurrent } = setup(bundle("x", ["stock"]), result)
    setCurrent(bundle("y", []))
    await settle()
    expect(trial.url()).toBeUndefined()
  })

  test("a single app is tried like a bundle", async () => {
    const { trial, log } = setup({ key: "app:stock", whole: { part: "stock" }, parts: [{ slug: "stock", name: "Stock", change: true }] }, result)
    await settle()
    expect([trial.url(), log.asked]).toEqual(["stock-admin-1", [{ part: "stock" }]])
  })
})
