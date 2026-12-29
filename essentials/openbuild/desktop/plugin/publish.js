// What the publish window decides, without anything of the program.

/** @typedef {"working" | "ready" | "checking" | "live"} PublishState */

/** @returns {PublishState} */
function publishState(review) {
    if (review.busy) return "working";
    if (review.parts.length && review.parts.every((part) => part.state === "current")) return "live";
    return review.ready && review.parts.some((part) => part.state === "new") ? "ready" : "checking";
}

/** Exactly what the person read: each new build, its design, and what the apps may do in each other. */
function confirmation(review) {
    return {
        parts: review.parts.flatMap((part) =>
            part.state === "new" && part.deploymentId
                ? [{ slug: part.slug, deploymentId: part.deploymentId, ...(part.design ? { design: { version: part.design.version, hash: part.design.hash } } : {}) }]
                : [],
        ),
        calls: review.calls.map((call) => call.key),
    };
}

/** A release goes back only while every part still runs what it brought, and by somebody who may switch each of them. */
function canTakeBack(release, isAdmin) {
    if (release.mayTakeBack === false || release.kind === "rollback" || release.undoneById || !release.parts.length) return false;
    return release.parts.every((part) => part.current && (part.from !== null || part.first) && (isAdmin || !part.needsAdmin));
}

const GATE_KINDS = ["build", "models", "contracts", "tests", "design", "data", "calls", "used", "unfinished"];

/** The checks the window has words for. A newer platform may send others. */
const gates = (part) => part.kinds.filter((kind) => GATE_KINDS.includes(kind));

const passed = (part) => part.ok || part.awaitingConfirmation === true;

/** The button's text: whoever may not publish asks the admins, and who allows something along with it is told so. */
function publishAction(review) {
    if (!review.viewer.mayPublish) return "publish.request";
    return review.calls.length ? "publish.allow" : "publish";
}

/** What anyone on the internet will see with this version and could not before; an older portal does not say. */
const openings = (part) =>
    part.state === "new"
        ? (part.opens ?? []).map((opening) => ({
              line: opening.fields.length ? `${opening.label}: ${opening.fields.map((field) => field.label).join(", ")}` : opening.label,
              onlyIf: opening.onlyIf,
              files: opening.fields.filter((field) => field.file).map((field) => field.label),
          }))
        : [];

module.exports = { canTakeBack, confirmation, gates, openings, passed, publishAction, publishState };
