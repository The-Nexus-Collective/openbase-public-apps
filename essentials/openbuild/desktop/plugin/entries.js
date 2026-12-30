// What the workspace has, and what a chat works on. No service of the program is used here, so `node --test` runs it.

const { dataOf } = require("./data.js");

/** @typedef {"app" | "site"} Kind */
/** @typedef {"offline" | "building" | "new" | "changed" | "live"} Status */

const TAILS = {
    pl: { ą: "a~", ć: "c~", ę: "e~", ł: "l~", ń: "n~", ó: "o~", ś: "s~", ź: "z~", ż: "z~~" },
    no: { æ: "z~", ø: "z~~", å: "z~~~" },
};
const PLAIN = { ß: "ss", æ: "ae", ø: "o", ł: "l", đ: "d", œ: "oe" };

/** The script engine compares by code point only, so letters are put where the person's language has them. */
function sortKey(text, language) {
    const tail = TAILS[(language ?? "").slice(0, 2).replace("nb", "no")] ?? {};
    return [...text.toLowerCase()].map((letter) => tail[letter] ?? PLAIN[letter] ?? letter.normalize("NFD").replace(/[\u0300-\u036f]/g, "")).join("");
}

function byName(a, b, language) {
    const [x, y] = [sortKey(a, language), sortKey(b, language)];
    return x < y ? -1 : x > y ? 1 : 0;
}

const folderKey = (path) => path.replace(/[\\/]+$/, "").replaceAll("\\", "/");

function sameFolder(a, b) {
    return Boolean(a) && Boolean(b) && folderKey(a) === folderKey(b);
}

const NOTHING = { offline: false, busy: false, building: false, changes: [], usedBy: [], unfinished: null };

/** All apps and websites the person may change. What waits to go live comes first, the newest change on top. */
function partsOf(listing, language) {
    if (!listing) return [];
    const rows = listing.overview?.parts ?? [];
    const known = new Map(
        rows.map((part) => {
            const users = rows.filter((other) => other.uses?.some((used) => used.slug === part.slug)).map((other) => other.name);
            return [part.slug, { ...part, uses: part.uses?.map((used) => used.name), usedBy: [...new Set([...part.usedBy, ...users])] }];
        }),
    );
    const of = (single, kind) => {
        const more = known.get(single.slug);
        known.delete(single.slug);
        return {
            ...NOTHING,
            ...more,
            key: `${kind}:${single.slug}`,
            slug: single.slug,
            name: single.name,
            kind,
            directory: single.directory,
            live: more?.live ?? single.published,
            built: single.published || single.hasPreview,
        };
    };
    const parts = [
        ...listing.apps.map((app) => ({ ...of(app, "app"), app })),
        ...listing.sites.map((site) => ({ ...of(site, "site"), site })),
        // A website that is offline is in no list of what can be built on.
        ...[...known.values()].map((part) => ({ ...part, key: `${part.kind}:${part.slug}`, built: part.state !== "unbuilt" })),
    ];
    const newest = (part) => part.changes[0]?.at ?? "";
    return parts.sort((a, b) => (newest(a) === newest(b) ? byName(a.name, b.name, language) : newest(a) < newest(b) ? 1 : -1));
}

const unpublished = (parts) => parts.filter((part) => part.changes.length > 0);

/** @returns {Status} */
function statusOf(parts) {
    const each = new Set(
        parts.map((part) => {
            if (part.offline) return "offline";
            if (!part.live) return part.built ? "new" : "building";
            return part.changes.length ? "changed" : "live";
        }),
    );
    // Several that stand differently are, together, something that is not live yet.
    return each.size === 1 ? [...each][0] : "changed";
}

function workOn(part) {
    return { key: part.key, name: part.name, whole: { part: part.slug }, parts: [part], app: part.app, site: part.site };
}

const together = (key, whole, parts, name = parts.map((part) => part.name).join(", ")) => ({ key, name, whole, parts });

/** Several at once, as the overview publishes them. */
const workOnAll = (parts) => (parts.length === 1 ? workOn(parts[0]) : together("parts", { parts: parts.map((part) => part.slug) }, parts));

/** As many as one step names (host/src/whole.rs); what they need comes along. */
const MAX_TOGETHER = 24;

/** What "Publish all" takes: something unfinished would hold the others back. */
const publishable = (parts) => unpublished(parts).filter((part) => !part.unfinished && !part.offline).slice(0, MAX_TOGETHER);

/** What a chat changed. While that is nothing, a chat in the folder of an app, website or group still shows that one. */
function workOf(listing, parts, chat) {
    if (!listing) return undefined;
    const known = listing.overview?.chats.find((one) => one.key === chat.id);
    const named = (slugs) => parts.filter((part) => slugs.includes(part.slug));
    if (known) {
        const changed = named(known.parts.filter((part) => part.changed).map((part) => part.slug));
        if (changed.length > 1) return together(`chat:${known.key}`, { parts: changed.map((part) => part.slug) }, changed);
        if (changed[0]) return workOn(changed[0]);
    }
    const own = parts.find((part) => sameFolder(part.directory, chat.directory));
    if (own) return workOn(own);
    const bundle = listing.bundles.find((one) => sameFolder(one.directory, chat.directory));
    return bundle && together(`bundle:${bundle.id}`, { bundle: bundle.id }, named(bundle.parts.filter((part) => part.change).map((part) => part.slug)), bundle.name);
}

/** What opens in a test environment. A single website does not when the person wants to see it with real data, or when it has no data of apps at all (ADR 0145). */
function tryableOf(work, chosen) {
    return work && (!work.site || dataOf(work.parts[0], chosen) === "test") ? { key: work.key, whole: work.whole, parts: work.parts } : undefined;
}

module.exports = { byName, partsOf, publishable, sameFolder, statusOf, tryableOf, unpublished, workOf, workOn, workOnAll };
