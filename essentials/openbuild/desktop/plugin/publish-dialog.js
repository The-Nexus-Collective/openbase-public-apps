// The one way to publish, for an app, a website and several of them: what goes live, how it works and
// what is still missing, one button, and what went live before.

const ui = require("@opencode/ui");
const { changesList } = require("./changes.js");
const { box, button, dialog, kindIcon, lines, para, small, spinner } = require("./look.js");
const { canTakeBack, confirmation, gates, openings, passed, publishAction, publishState } = require("./publish.js");
const { said } = require("./store.js");

/** While the agent works, the window looks again on its own until there is something to publish. */
const LOOK_AGAIN = 5;
const INDENT = 26;

const names = (parts) => parts.map((part) => part.name).join(", ");
const title = (text) => ui.text(text, { size: 13, lineHeight: 20, weight: "medium", color: "text-strong" });

function createPublishDialog(ctx, store) {
    const Dialog = ctx.GetService("Dialog");
    const { T } = store;
    /** The window that is open; a late answer for one that was closed finds another here. */
    let at = null;

    async function load(mine) {
        const review = await store.ask("review", { tenant: mine.tenant, whole: mine.work.whole });
        if (at !== mine) return;
        mine.review = review;
        store.touch();
    }
    function first(mine) {
        mine.error = null;
        store.touch();
        load(mine).catch((cause) => {
            mine.error = said(cause);
            store.touch();
        });
    }
    async function watch(mine) {
        while (at === mine) {
            await task.wait(LOOK_AGAIN);
            if (at === mine && mine.review?.busy && !mine.busy) await load(mine).catch(() => {});
        }
    }

    function open(work, history = false) {
        const tenant = store.tenant();
        if (!tenant) return;
        at = { tenant, work, history, review: null, busy: false, error: null, done: null, undoing: null, toggled: {} };
        Dialog.Open("publish");
        first(at);
        task.spawn(watch, at);
    }
    function close() {
        at = null;
        Dialog.Close();
    }

    async function change(mine, work) {
        if (mine.busy) return;
        Object.assign(mine, { busy: true, error: null, done: null, undoing: null });
        store.touch();
        try {
            mine.done = await work();
            store.refresh();
        } catch (cause) {
            mine.error = said(cause);
        }
        await load(mine).catch(() => {});
        mine.busy = false;
        store.touch();
    }
    const publish = (mine) =>
        change(mine, async () => {
            const { published } = await store.ask("publish", { tenant: mine.tenant, whole: mine.work.whole, ...confirmation(mine.review) });
            return published ? "published" : "requested";
        });
    const takeBack = (mine, release) =>
        change(mine, async () => {
            await store.ask("takeBack", { tenant: mine.tenant, whole: mine.work.whole, release: release.id });
            return "undone";
        });

    /** A part that opens and closes, with what it starts as. */
    function fold(mine, key, text, initially, children) {
        const shown = mine.toggled[key] ?? initially;
        const flip = () => {
            mine.toggled[key] = !shown;
            store.touch();
        };
        return ui.col({ key, w: "full", gap: 8 }, [
            ui.row({ key: `${key}-head`, gap: 6, align: "center", role: "button", focusable: true, label: text, onPress: flip }, [
                ui.icon(shown ? "chevron-down" : "chevron-right", { size: 14, color: "icon-weak" }),
                small(text, { wrap: false }),
            ]),
            ...(shown ? children() : []),
        ]);
    }

    function design({ summary, rules, decisions, sharing, scenarios }) {
        const block = (text, children) => ui.col({ w: "full", gap: 6 }, [title(text), ...children]);
        const shared = [
            ...(sharing.gives.length ? [small(T("publish.how.gives")), lines(sharing.gives)] : []),
            ...(sharing.uses.length ? [small(T("publish.how.uses")), lines(sharing.uses)] : []),
        ];
        const step = (text, said) => ui.row({ w: "full", gap: 12, align: "start" }, [small(text, { w: 104 }), para(said, { grow: 1, shrink: true })]);
        return box([
            para(summary),
            rules.length ? block(T("publish.how.rules"), [lines(rules.map((rule) => rule.text))]) : null,
            decisions.length ? block(T("publish.how.decisions"), [lines(decisions), small(T("publish.how.decisions.hint"))]) : null,
            shared.length ? block(T("publish.how.sharing"), shared) : null,
            scenarios.length
                ? block(T("publish.how.examples"), scenarios.map((one) =>
                      ui.col({ key: one.id, w: "full", px: 12, py: 8, gap: 2, radius: 8, fill: "bg-base", border: "border-weak" }, [
                          step(T("publish.how.given"), one.given),
                          step(T("publish.how.when"), one.when),
                          step(T(one.refused ? "publish.how.refused" : "publish.how.then"), one.then),
                      ]),
                  ))
                : null,
        ], { gap: 16 });
    }

    /** Read before publishing: what anyone on the internet sees with this version and could not before. It stops nobody. */
    function newlyPublic(parts, named) {
        const all = parts.flatMap((part) => openings(part).map((opening, i) => ({ ...opening, key: `opening-${part.slug}-${i}`, name: named && !i ? part.name : null })));
        if (!all.length) return null;
        return box([
            ui.row({ w: "full", gap: 8, align: "start" }, [ui.icon("outline-globe", { size: 16, color: "status-warning" }), title(T("publish.opens"))]),
            ...all.map((opening) =>
                ui.col({ key: opening.key, w: "full", pl: 24 }, [
                    opening.name ? title(opening.name) : null,
                    para(opening.line),
                    opening.onlyIf.length ? small(T("publish.opens.onlyIf", { fields: store.either(opening.onlyIf) })) : null,
                    opening.files.length ? small(T("publish.opens.files", { fields: opening.files.join(", ") })) : null,
                ]),
            ),
            small(T("publish.opens.hint"), { pl: 24 }),
        ], { fill: "status-warning-bg" });
    }

    function row(mine, part) {
        const current = part.state === "current";
        const blocked = !current && !passed(part);
        const several = mine.review.parts.length > 1;
        const missing = current ? [] : (part.site?.missing ?? []);
        const pending = current ? [] : (part.pending ?? []);
        const label = current ? "publish.part.current" : blocked ? "publish.part.notReady" : "publish.part.ready";
        const more = [
            several ? null : newlyPublic([part]),
            part.neededBy?.length ? small(T("publish.neededBy", { parts: part.neededBy.join(", ") })) : null,
            pending.length
                ? changesList(store, { changes: pending, label: T("publish.changes"), all: mine.toggled[`all-${part.slug}`] === true, onLeave: close, onAll: () => {
                      mine.toggled[`all-${part.slug}`] = true;
                      store.touch();
                  } })
                : null,
            blocked
                ? ui.col({ w: "full", gap: 6 }, [
                      para(T("publish.missing")),
                      lines(gates(part).map((kind) => T(`publish.gate.${kind}`))),
                      part.reasons.length ? fold(mine, `reasons-${part.slug}`, T("publish.details"), false, () => [lines(part.reasons, { size: 12, color: "text-weak" })]) : null,
                  ])
                : null,
            missing.length ? ui.col({ w: "full", gap: 6 }, [para(T("publish.site.missing"), { color: "text-weak" }), lines(missing.map((item) => T(`publish.site.${item}`)), { color: "text-weak" })]) : null,
            ...(part.site?.empty ?? []).map((app) =>
                box([
                    para(T("publish.empty", { app: app.name })),
                    app.live ? ui.row({ w: "full" }, [button(T("publish.open", { name: app.name }), () => store.openLive(app.slug, null), { key: `fill-${app.slug}`, variant: "neutral" })]) : null,
                ], { key: `empty-${app.slug}`, fill: "status-warning-bg" }),
            ),
            part.design ? fold(mine, `design-${part.slug}`, T("publish.how"), !several && part.design.status !== "confirmed", () => [design(part.design)]) : null,
        ].filter(Boolean);
        return ui.col({ key: part.slug, w: "full", px: 14, py: 12, gap: 10, role: "listitem" }, [
            ui.row({ w: "full", gap: 10, align: "center" }, [
                kindIcon(part.kind),
                ui.text(part.name, { size: 13, weight: "medium", color: "text-strong", grow: 1, shrink: true, truncate: true }),
                small(T(label), { wrap: false, color: blocked ? "text-weak" : "status-success" }),
            ]),
            more.length ? ui.col({ w: "full", gap: 12, pl: INDENT }, more) : null,
        ]);
    }

    function result(mine) {
        const reachable = mine.done === "published" ? mine.review.parts.filter((part) => part.state === "current" && (part.kind === "app" || part.site?.url)) : [];
        return box([
            ui.row({ w: "full", gap: 8, align: "start", role: "status" }, [ui.icon("circle-check", { size: 16, color: "status-success" }), para(T(`publish.done.${mine.done}`), { grow: 1, shrink: true })]),
            ...reachable.map((part) =>
                ui.row({ key: `open-${part.slug}`, w: "full", gap: 12, align: "center", pl: 24 }, [
                    button(T("publish.open", { name: part.name }), () => store.openLive(part.slug, part.site?.url ?? null), { variant: "neutral", icon: "square-arrow-top-right" }),
                    part.site?.url ? small(part.site.url, { shrink: true, truncate: true, wrap: false }) : null,
                ]),
            ),
        ]);
    }

    function releaseRow(mine, release) {
        const facts = [store.when(release.at), release.by, release.undoneById ? T("publish.releases.undone") : ""].filter(Boolean).join(" · ");
        const ask = () => {
            mine.undoing = release;
            store.touch();
        };
        return ui.row({ key: release.id, w: "full", gap: 12, py: 8, align: "center" }, [
            ui.col({ grow: 1, shrink: true, minW: 0 }, [para(T(release.kind === "rollback" ? "publish.releases.back" : "publish.releases.live", { parts: names(release.parts) })), small(facts)]),
            canTakeBack(release, mine.review.viewer.isAdmin) ? button(T("publish.undo"), ask, { key: `undo-${release.id}`, disabled: mine.busy }) : null,
        ]);
    }

    function content(mine) {
        const { review } = mine;
        if (!review) return mine.error ? [] : [ui.row({ w: "full", justify: "center", py: 24 }, [spinner(20)])];
        const list = ui.col({ key: "parts", w: "full", radius: 10, border: "border-weak", role: "list", label: T("publish.parts") }, [
            ...(review.parts.length ? review.parts.flatMap((part, i) => [i ? ui.divider({ key: `line-${part.slug}`, color: "border-weak" }) : null, row(mine, part)]) : [para(T("bundle.view.none"), { px: 14, py: 12, color: "text-weak" })]),
        ]);
        const calls = () => ui.col({ key: "calls", w: "full", gap: 8 }, [title(T("publish.calls")), lines(review.calls.map(({ caller, what, holder }) => T("publish.calls.sentence", { caller, what, holder }))), small(T("publish.calls.hint"))]);
        return [
            // Of several parts, before their list: under the texts of the others nobody would see it.
            !mine.history && review.parts.length > 1 ? newlyPublic(review.parts, true) : null,
            mine.history ? null : list,
            !mine.history && review.calls.length ? calls() : null,
            mine.history && !review.releases.length ? para(T("publish.history.none"), { color: "text-weak" }) : null,
            review.releases.length ? ui.col({ key: "releases", w: "full", gap: 4 }, [title(T("publish.releases")), ...review.releases.map((release) => releaseRow(mine, release))]) : null,
        ];
    }

    function footer(mine) {
        const { review } = mine;
        const fresh = mine.history || !review ? [] : review.parts.filter((part) => part.state === "new");
        if (!fresh.length || mine.done === "requested") {
            return [ui.spacer(), !review && mine.error ? button(T("publish.retry"), () => first(mine), { size: "normal" }) : null, button(T("publish.close"), close, { size: "normal", variant: "neutral" })];
        }
        const hint = !review.viewer.mayPublish ? T("publish.member") : fresh.length > 1 ? T("publish.together") : "";
        return [
            small(hint, { grow: 1, shrink: true }),
            button(T("publish.cancel"), close, { size: "normal", disabled: mine.busy }),
            button(T(publishAction(review)), () => task.spawn(publish, mine), { key: "publish-now", size: "normal", variant: "contrast", loading: mine.busy, disabled: mine.busy || publishState(review) !== "ready" }),
        ];
    }

    function askTakeBack(mine, release) {
        const [before, added] = [release.parts.filter((part) => !part.first), release.parts.filter((part) => part.first)];
        const back = () => {
            mine.undoing = null;
            store.touch();
        };
        return dialog({
            title: T("publish.undo.ask"),
            body: [
                before.length ? para(T("publish.undo.before", { parts: names(before) })) : null,
                added.length ? para(T("publish.undo.offline", { parts: names(added) })) : null,
                release.losers?.length ? para(T("publish.undo.losers", { parts: release.losers.join(", ") }), { color: "status-warning" }) : null,
                para(T("publish.undo.kept")),
            ],
            footer: [ui.spacer(), button(T("publish.cancel"), back, { size: "normal" }), button(T("publish.undo"), () => task.spawn(takeBack, mine, release), { key: "undo-now", size: "normal", variant: "contrast" })],
        });
    }

    function render() {
        const mine = at;
        if (!mine) return null;
        if (mine.undoing) return askTakeBack(mine, mine.undoing);
        const heading = mine.history ? T("publish.history", { name: mine.work.name }) : mine.work.key === "parts" ? T("publish.ask.several") : T("publish.ask", { name: mine.work.name });
        return dialog({
            title: heading,
            description: !mine.history && !mine.done && mine.review ? T(`publish.state.${publishState(mine.review)}`) : undefined,
            body: [mine.done && mine.review ? result(mine) : null, mine.error ? para(mine.error, { color: "status-danger", role: "alert" }) : null, ...content(mine)],
            footer: footer(mine),
        });
    }

    ctx.AddDialog({
        id: "publish",
        title: T("publish"),
        size: "tall",
        render: (view) => view.Memo("publish", store.version(), render),
        onDismiss: () => {
            at = null;
        },
    });
    return open;
}

module.exports = { createPublishDialog };
