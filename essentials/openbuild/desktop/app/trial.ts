import { createEffect, createMemo, createSignal, on, onCleanup, untrack } from "solid-js"
import type { Trial as Environment, Whole } from "@opencode/gui-plugins/openbase/store"
import type { Tryable } from "./entries"

/** In the order a menu lists them (services/app-platform/src/sandboxes.ts). */
export const TRIAL_PEOPLE = ["visitor", "customer", "admin", "manager", "employee", "colleague", "member"] as const
export type TrialPerson = (typeof TRIAL_PEOPLE)[number]

export type TrialPart = { slug: string; name: string; people: TrialPerson[] }

export type TrialState = "off" | "starting" | "open" | "none" | "failed"

type EnvironmentPart = Environment["parts"][number]

const peopleOf = (part: EnvironmentPart) => TRIAL_PEOPLE.filter((who) => part.links[who])

/** A website is looked at as its visitor; an app shows most to an admin. */
function firstPerson(part: EnvironmentPart): TrialPerson | undefined {
  const people = peopleOf(part)
  return part.kind !== "site" && people.includes("admin") ? "admin" : people[0]
}

/** Where one part of a test environment opens when nobody has chosen a person. */
export function linkTo(trial: Environment, slug: string): string | undefined {
  const part = trial.parts.find((item) => item.slug === slug)
  const who = part && firstPerson(part)
  return who && part.links[who]
}

/**
 * The preview of an app or a bundle: all its parts in one test environment, and which part the person sees as whom.
 * Changing either stays in the same environment, so what a visitor did is there for the team to see.
 */
export function createTrial(input: {
  target: () => Tryable | undefined
  tenant: () => string | undefined
  /** The preview is shown beside the chat. */
  shown: () => boolean
  /** One of its parts has a build, so there is something to open. */
  built: () => boolean
  run: (tenant: string, whole: Whole) => Promise<Environment>
  fail: (cause: unknown) => void
}) {
  const [held, setHeld] = createSignal<{ key: string; trial: Environment }>()
  const [loading, setLoading] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const [picked, setPicked] = createSignal<{ slug?: string; person?: TrialPerson }>({})
  let ticket = 0
  let expiry: ReturnType<typeof setTimeout> | undefined

  const key = createMemo(() => input.target()?.key)
  const trial = createMemo(() => (held()?.key === key() ? held()?.trial : undefined))
  const ended = (known: Environment) => Date.parse(known.sandbox.expiresAt) <= Date.now()

  const parts = createMemo((): TrialPart[] => {
    const names = new Map(input.target()?.parts.map((part) => [part.slug, part.name]))
    return (trial()?.parts ?? [])
      .map((part) => ({ slug: part.slug, name: names.get(part.slug) ?? part.name ?? part.slug, people: peopleOf(part) }))
      .filter((part) => part.people.length > 0)
  })
  const part = createMemo(() => parts().find((item) => item.slug === picked().slug) ?? parts()[0])
  const person = createMemo((): TrialPerson | undefined => {
    const current = part()
    if (!current) return undefined
    const wanted = picked().person
    if (wanted && current.people.includes(wanted)) return wanted
    const opened = trial()?.parts.find((item) => item.slug === current.slug)
    return opened && firstPerson(opened)
  })
  const url = createMemo(() => {
    const who = person()
    return who ? trial()?.parts.find((item) => item.slug === part()?.slug)?.links[who] : undefined
  })

  const state = createMemo((): TrialState => {
    if (!key() || !input.shown()) return "off"
    if (url()) return "open"
    if (loading()) return "starting"
    return failed() ? "failed" : "none"
  })

  /** A new test environment with the newest build of every part. The one on screen stays until it is ready. */
  const start = async () => {
    const target = untrack(input.target)
    const tenant = untrack(input.tenant)
    const mine = ++ticket
    clearTimeout(expiry)
    setFailed(false)
    if (!target || !tenant || !target.parts.length) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const next = await input.run(tenant, target.whole)
      if (mine !== ticket) return
      setHeld({ key: target.key, trial: next })
      expiry = setTimeout(renew, Math.max(0, Date.parse(next.sandbox.expiresAt) - Date.now()))
    } catch (cause) {
      if (mine !== ticket) return
      const known = untrack(trial)
      if (known && !ended(known)) input.fail(cause)
      else {
        setHeld(undefined)
        setFailed(untrack(input.built))
      }
    } finally {
      if (mine === ticket) setLoading(false)
    }
  }

  /** Starts one when it is looked at and there is none, or the last one has ended. */
  const renew = () => {
    if (!untrack(key) || !untrack(input.shown) || untrack(loading)) return
    const known = untrack(trial)
    if (!known || ended(known)) void start()
  }

  // One effect, not two: the order in which two of them run is not given, and clearing after starting would drop what was just asked for.
  createEffect(
    on(
      // The first part of something new arrives while its preview is already open.
      () => [key(), input.shown(), !!input.target()?.parts.length] as const,
      ([now], before) => {
        if (now !== before?.[0]) {
          ticket++
          clearTimeout(expiry)
          setHeld(undefined)
          setPicked({})
          setLoading(false)
          setFailed(false)
        }
        renew()
      },
    ),
  )
  onCleanup(() => {
    ticket++
    clearTimeout(expiry)
  })

  return {
    state,
    busy: loading,
    parts,
    part,
    person,
    url: () => (state() === "open" ? url() : undefined),
    pickPart: (slug: string) => setPicked((known) => ({ ...known, slug })),
    pickPerson: (who: TrialPerson) => setPicked((known) => ({ ...known, person: who })),
    start,
    renew,
    /** Forgets the environment, so the next look at it starts with the newest builds. */
    outdate: () => {
      if (untrack(input.shown)) void start()
      else {
        // One still on its way was started before this, with the builds of then.
        ticket++
        setLoading(false)
        setHeld(undefined)
      }
    },
  }
}

export type Trial = ReturnType<typeof createTrial>
