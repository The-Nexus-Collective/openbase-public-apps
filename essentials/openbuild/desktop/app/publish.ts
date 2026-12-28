import type { ReadParts, Release, Review } from "@opencode/gui-plugins/openbase/store"

export type PublishState = "working" | "ready" | "checking" | "live"

export function publishState(review: Review): PublishState {
  if (review.busy) return "working"
  if (review.parts.length && review.parts.every((part) => part.state === "current")) return "live"
  return review.ready && review.parts.some((part) => part.state === "new") ? "ready" : "checking"
}

/** Exactly what the person read: each new build, its design, and what the apps may do in each other. */
export function confirmation(review: Review): ReadParts {
  return {
    parts: review.parts.flatMap((part) =>
      part.state === "new" && part.deploymentId
        ? [{ slug: part.slug, deploymentId: part.deploymentId, ...(part.design ? { design: { version: part.design.version, hash: part.design.hash } } : {}) }]
        : [],
    ),
    calls: review.calls.map((call) => call.key),
  }
}

/** A release goes back only while every part still runs what it brought, and by somebody who may switch each of them. */
export function canTakeBack(release: Release, isAdmin: boolean): boolean {
  if (release.mayTakeBack === false || release.kind === "rollback" || release.undoneById || !release.parts.length) return false
  return release.parts.every((part) => part.current && (part.from !== null || part.first) && (isAdmin || !part.needsAdmin))
}
