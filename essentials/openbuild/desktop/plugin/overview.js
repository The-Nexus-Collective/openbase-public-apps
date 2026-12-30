// The workspace's start, in place of OpenCode's Home: all its websites and apps, what of them is not live yet,
// and everything the person can do with each.

const ui = require("@opencode/ui");
const { changesList } = require("./changes.js");
const { emptyApps, flowsOf, waitsFor } = require("./data.js");
const { publishable, statusOf, workOn, workOnAll } = require("./entries.js");
const { appMark, button, centered, para, small, spinner, status } = require("./look.js");

const KINDS = ["site", "app"];

const host = (url) => {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
};

function createOverview(ctx, store, dialogs) {
    const Menu = ctx.GetService("Menu");
    const { T } = store;
    let filter = "all";
    /** Rows that show what changed, rows that show all of it, and rows whose preview is being opened. */
    const open = new Set();
    const whole = new Set();
    const opening = new Set();
    const flip = (set, key) => {
        if (!set.delete(key)) set.add(key);
        store.touch();
    };

    function preview(part) {
        flip(opening, part.key);
        store.run(async () => {
            try {
                await store.openPreview(part);
            } finally {
                flip(opening, part.key);
            }
        });
    }

    /** The data the preview button does not show, for a website that has the choice. */
    function otherData(part) {
        const data = part.site && part.built && !part.offline && store.previewData(part);
        return data && !waitsFor(part).length ? (data === "test" ? "real" : "test") : undefined;
    }

    function actions(part) {
        const other = otherData(part);
        const usable = !part.offline;
        const item = (id, title, more) => ({ id, title, ...more });
        const groups = [
            [usable && item("chat", T("parts.chat"), { icon: "edit" }), usable && part.live && item("view", T("parts.view"), { icon: "square-arrow-top-right" }), other && item("other", T(`data.preview.${other}`), { icon: "eye" })],
            [
                usable && item("publish", T("publish")),
                usable && item("earlier", T("parts.earlier")),
                (part.kind === "site" ? usable : part.app?.canRename) && item("rename", T("app.rename")),
                part.kind === "site" && item("domains", T("site.domains")),
                part.kind === "site" && store.isAdmin() && (usable ? item("offline", T("site.offline")) : item("online", T("site.online"))),
            ],
            [
                item("manage", T("manage.open")),
                part.directory && item("reveal", T("app.reveal")),
                part.kind === "app" && item("delete", T("app.delete"), { danger: true }),
            ],
        ];
        return groups.map((group) => group.filter(Boolean)).filter((group) => group.length).flatMap((group, i) => (i ? [{ kind: "separator" }, ...group] : group));
    }

    async function choose(part) {
        // What a choice is about is settled when it is made: a chat of another workspace may come to the front meanwhile.
        const tenant = store.tenant();
        const picked = await Menu.OpenAsync({ anchorKey: `menu-${part.key}`, label: T("parts.menu", { name: part.name }), align: "end", minWidth: 220, items: actions(part) });
        const does = {
            chat: () => store.chatAbout(part),
            view: () => store.openLive(part.slug, part.site?.liveUrl ?? null, part.site?.managePath),
            other: () => {
                store.chooseData(part.slug, otherData(part));
                preview(part);
            },
            publish: () => dialogs.publish(workOn(part)),
            earlier: () => dialogs.publish(workOn(part), true),
            rename: () => dialogs.rename(tenant, part),
            domains: () => dialogs.domains(tenant, part),
            offline: () => dialogs.offline(tenant, part),
            online: () => store.run(async () => {
                await store.ask("setOffline", { tenant, slug: part.slug, offline: false });
                store.refresh();
            }),
            manage: () => store.manageWork(workOn(part)),
            reveal: () => store.run(() => store.ask("reveal", { tenant, directory: part.directory })),
            delete: () => dialogs.remove(tenant, part),
        };
        if (picked) does[picked]?.();
    }

    function facts(part) {
        const state = statusOf([part]);
        const { version } = part;
        const label = version ? T("parts.version", { number: version.number, date: store.when(version.since) }) : state === "changed" ? T("parts.status.live") : undefined;
        return ui.row({ w: "full", gap: 12, wrap: true, align: "center" }, [
            status(store, state, label),
            part.live && part.changes.length ? small(T("parts.changes", { count: part.changes.length }), { weight: "medium", color: "text-strong", wrap: false }) : null,
            !part.live && !part.offline && part.changes[0] ? small(T("parts.newest", { date: store.when(part.changes[0].at) }), { wrap: false }) : null,
            part.busy || part.building ? ui.row({ gap: 6, align: "center" }, [spinner(12), small(T(part.busy ? "parts.busy" : "parts.building"), { wrap: false })]) : null,
            part.unfinished ? small(T("parts.unfinished"), { weight: "medium", color: "status-warning", wrap: false }) : null,
        ]);
    }

    function connections(part) {
        const { kind, uses, usedBy, built } = part;
        const flows = flowsOf(part, store.language()).map(({ key, args }) => T(key, args));
        const said = [
            ...flows,
            ...(flows.length ? [] : uses?.length ? [T("parts.uses", { names: uses.join(", ") })] : uses && built && kind === "site" ? [T("parts.uses.none")] : []),
            ...(usedBy.length ? [T("parts.usedBy", { names: usedBy.join(", ") })] : []),
        ];
        return said.length ? small(said.join(" · ")) : null;
    }

    /** A website whose app has nothing yet looks broken to its visitors, and nothing else says why. */
    function empty(part) {
        if (!part.live) return [];
        return emptyApps(part).map((app) =>
            ui.row({ key: `empty-${app.slug}`, w: "full", gap: 8, align: "center", wrap: true }, [
                ui.icon("warning", { size: 14, color: "status-warning" }),
                small(T("parts.empty.app", { app: app.name }), { color: "text-base", shrink: true }),
                button(T("publish.open", { name: app.name }), () => store.openLive(app.slug, null)),
            ]),
        );
    }

    function details(part) {
        return ui.col({ key: "details", w: "full", gap: 12, pl: 44, pt: 12 }, [
            part.unfinished ? para(T("parts.unfinished.hint", { note: part.unfinished.note }), { color: "text-weak" }) : null,
            part.changes.length ? changesList(store, { changes: part.changes, label: T("changes.title"), all: whole.has(part.key), onAll: () => flip(whole, part.key) }) : null,
        ]);
    }

    function previewHelp(part) {
        const data = store.previewData(part);
        return [T("parts.preview.title"), data && T(`data.preview.${data}`)].filter(Boolean).join(" · ");
    }

    function row(part) {
        const url = part.live ? part.site?.liveUrl : null;
        const more = part.changes.length > 0 || Boolean(part.unfinished);
        const shown = open.has(part.key);
        return ui.col({ key: part.key, w: "full", py: 12, role: "listitem" }, [
            ui.row({ w: "full", gap: 12, align: "center" }, [
                appMark(store, part.app, part.name, 32),
                ui.col({ grow: 1, shrink: true, minW: 0 }, [
                    ui.row({ w: "full", gap: 8, align: "center" }, [
                        ui.text(part.name, { size: 14, weight: "medium", color: "text-strong", truncate: true, shrink: true }),
                        url
                            ? ui.box({ key: "live", role: "link", focusable: true, cursor: "pointer", shrink: true, label: T("publish.open", { name: part.name }), onPress: () => store.openLive(part.slug, url) }, [
                                  small(host(url), { wrap: false, truncate: true }),
                              ])
                            : null,
                    ]),
                    facts(part),
                    connections(part),
                    ...empty(part),
                ]),
                more
                    ? ui.iconButton({ key: `more-${part.key}`, icon: shown ? "chevron-down" : "chevron-right", variant: "ghost-muted", size: "small", expanded: shown, label: `${T("changes.show")}: ${part.name}`, onPress: () => flip(open, part.key) })
                    : null,
                part.built && !part.offline
                    ? button(T("site.preview"), () => preview(part), { label: T("parts.preview", { name: part.name }), help: previewHelp(part), loading: opening.has(part.key), disabled: opening.has(part.key) })
                    : null,
                part.changes.length && !part.offline ? button(T("publish"), () => dialogs.publish(workOn(part)), { label: T("publish.ask", { name: part.name }), variant: "neutral" }) : null,
                ui.iconButton({ key: `menu-${part.key}`, icon: "outline-dots", variant: "ghost-muted", size: "small", label: T("parts.menu", { name: part.name }), menuTrigger: true, onPress: () => store.run(() => choose(part)) }),
            ]),
            shown && more ? details(part) : null,
        ]);
    }

    function group(kind, some) {
        if (!some.length) return null;
        return ui.col({ key: kind, w: "full", pt: 28 }, [
            ui.text(T(`parts.group.${kind}`), { size: 13, weight: "semibold", color: "text-strong" }),
            ui.col({ w: "full", mt: 8, role: "list" }, some.flatMap((part) => [ui.divider({ key: `line-${part.key}`, color: "border-weak" }), row(part)])),
        ]);
    }

    function body() {
        const all = store.parts();
        if (store.failed()) return [ui.row({ gap: 12, align: "center", pt: 12 }, [para(T("parts.loadFailed"), { color: "text-weak" }), button(T("apps.reload"), store.refresh)])];
        if (!store.listing()) return [ui.row({ pt: 20 }, [spinner(16)])];
        const shown = filter === "waiting" ? store.waiting() : all;
        if (shown.length) return KINDS.map((kind) => group(kind, shown.filter((part) => part.kind === kind)));
        return [
            para(T(all.length ? "parts.waiting.none" : "parts.empty"), { color: "text-weak", pt: 20 }),
            !all.length && store.canStart() ? ui.row({ pt: 16 }, [ui.button({ text: T("chats.new"), variant: "contrast", onPress: () => store.begin() })]) : null,
        ];
    }

    function overview() {
        const waiting = store.waiting();
        const together = publishable(store.parts());
        return ui.col({ w: "full" }, [
            ui.text(T("parts.title"), { size: 22, weight: "semibold", color: "text-strong" }),
            store.parts().length
                ? ui.row({ w: "full", gap: 12, align: "center", wrap: true, pt: 20 }, [
                      ui.segmented({
                          key: "filter",
                          label: T("parts.filter"),
                          value: filter,
                          showLabels: true,
                          items: [
                              { id: "all", label: T("parts.filter.all") },
                              { id: "waiting", label: T("parts.filter.waiting", { count: waiting.length }) },
                          ],
                          onChange: (event) => {
                              filter = event.value === "waiting" ? "waiting" : "all";
                              store.touch();
                          },
                      }),
                      ui.spacer(),
                      together.length > 1 ? button(T("parts.publishAll"), () => dialogs.publish(workOnAll(together)), { variant: "neutral" }) : null,
                  ])
                : null,
            ...body(),
        ]);
    }

    function render() {
        const here = store.current();
        if (!here) return null;
        if (here.phase === "failed") {
            return ui.col({ w: "full", h: 240 }, [
                centered([
                    para(T("workspace.failed", { workspace: here.name }), { color: "text-weak" }),
                    here.error ? small(here.error, { textAlign: "center" }) : null,
                    ui.button({ text: T("workspace.retry"), variant: "neutral", onPress: () => store.connect(here.tenant) }),
                ]),
            ]);
        }
        if (here.phase !== "ready") return ui.col({ w: "full", h: 240 }, [centered([spinner(20), para(T("workspace.starting", { workspace: here.name }), { color: "text-weak" })])]);
        return overview();
    }

    ctx.AddSlot({ id: "overview", at: "home.main", order: 0, render: (view) => view.Memo("overview", store.version(), render) });
}

module.exports = { createOverview };
