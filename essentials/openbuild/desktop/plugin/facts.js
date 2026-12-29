// Small facts the screens need, without anything of the program.

/** Expiry of the embed token in a preview address, in milliseconds, or null when the address carries none. */
function previewLinkExpiry(url) {
    try {
        const payload = new URL(url).searchParams.get("openbase_preview")?.split(".")[1];
        if (!payload) return null;
        const padded = payload.replace(/-/g, "+").replace(/_/g, "/");
        const { exp } = JSON.parse(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)));
        return typeof exp === "number" ? exp * 1000 : null;
    } catch {
        return null;
    }
}

function sameCommit(build, head) {
    if (!head || build.length < 7 || head.length < 7) return false;
    const [left, right] = [build.toLowerCase(), head.toLowerCase()];
    return left.startsWith(right) || right.startsWith(left);
}

const running = (build) => build.status === "queued" || build.status === "building";

/** The newest build, a build still running, or the local commit once that commit is built. */
function working(builds, build, head) {
    if (running(build) || sameCommit(build.commit, head)) return true;
    return !builds.some(running) && builds[0] === build;
}

/** A name says something and hides nothing: a letter, a number or a symbol, and no character that turns or breaks the line. */
function validName(text, before) {
    const name = text.trim();
    return name !== before && [...name].length <= 80 && /[\p{L}\p{N}\p{S}]/u.test(name) && !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(name);
}

function initials(name) {
    const words = name.split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word));
    const first = [...(words[0] ?? "")][0] ?? "";
    const last = words.length > 1 ? ([...words[words.length - 1]][0] ?? "") : "";
    return (first + last).toUpperCase() || "?";
}

/** The text for why the platform refused to delete, from its reason. */
function deleteRefusal(reason) {
    if (reason === "admin" || reason === "retained" || reason === "revision") return `app.delete.${reason}`;
    if (reason === "retained,revision" || reason === "revision,retained") return "app.delete.both";
    return "app.delete.blocked";
}

/** The text for why the person may not build here, from the platform's reason. */
function buildRefusal(reason) {
    if (reason === "trial") return "build.trial";
    return reason === "members_off" ? "build.members" : "build.off";
}

/** Changes that say what they did, and how many do not: versions from before changes were described would only repeat that. */
function told(changes) {
    const said = changes.filter((change) => change.what.length > 0);
    return { said, unnamed: changes.length - said.length };
}

module.exports = { buildRefusal, deleteRefusal, initials, previewLinkExpiry, sameCommit, told, validName, working };
