// Which data the preview of a website shows, and which app gives and takes what (ADR 0145). An app is
// always tried with test data. No service of the program is used here, so `node --test` runs it.

/** @typedef {"test" | "real"} PreviewData */

/** The parameter the runtime takes the note on the page from (`NOTE_PARAM` in services/app-runtime/src/router.js). */
const NOTE = "openbase_note";

/** An older platform tells only whether the website calls apps. */
const usesApps = (site) => Boolean(site?.usesApps || site?.callsApps);

/** The apps that have to be live before the website shows anything real. */
const waitsFor = (part) => (part?.flows ?? []).filter((flow) => flow.shows.length && !flow.live).map((flow) => flow.name);

/** @returns {PreviewData | undefined} Nothing for a website without data of apps. */
function dataOf(part, chosen) {
    if (!part) return undefined;
    if (part.site && !usesApps(part.site)) return undefined;
    return part.site && chosen === "real" && !waitsFor(part).length ? "real" : "test";
}

/** Labels carry OpenBase.one's name of a language, the program has OpenCode's. */
const labelOf = ({ label, contract }, language) => label[language === "no" ? "nb" : (language ?? "").slice(0, 2)] ?? label.en ?? contract;

/** What the website shows from which app and what it sends there, for the texts `parts.shows` and `parts.sends`. */
function flowsOf(part, language) {
    const names = (data) => data.map((one) => labelOf(one, language)).join(", ");
    return (part.flows ?? []).flatMap(({ name, shows, sends }) => [
        ...(shows.length ? [{ key: "parts.shows", args: { what: names(shows), app: name } }] : []),
        ...(sends.length ? [{ key: "parts.sends", args: { what: names(sends), app: name } }] : []),
    ]);
}

/** Live apps the website shows and that have nothing for its visitors yet. */
const emptyApps = (part) => (part.flows ?? []).filter((flow) => flow.live && flow.empty);

/** `off` where the program says it beside the page, else the person's language for the note on the page. */
function withNote(url, value) {
    if (!url) return url;
    try {
        const at = new URL(url);
        at.searchParams.set(NOTE, value === "no" ? "nb" : value);
        return at.toString();
    } catch {
        return url;
    }
}

module.exports = { dataOf, emptyApps, flowsOf, usesApps, waitsFor, withNote };
