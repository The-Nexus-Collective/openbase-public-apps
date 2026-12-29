// What the person does with one app or website: rename, delete, take offline, and a website's own domains.
// Each keeps the workspace it was opened in: a chat of another one may come to the front while it is shown.

const ui = require("@opencode/ui");
const { deleteRefusal, validName } = require("./facts.js");
const { box, button, dialog, lines, para, small, spinner } = require("./look.js");
const { said } = require("./store.js");

/** The same grace as `DELETE_GRACE_DAYS` in `packages/services`, which the program cannot import. */
const DELETE_GRACE_DAYS = 30;

const wide = /** @type {const} */ ({ size: "normal" });

function createPartDialogs(ctx, store) {
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const { T } = store;
    const editor = ctx.CreateEditor();
    /** The dialog that is open: what it is about, whether it works, and what went wrong. */
    let at = null;

    function open(id, tenant, part, more) {
        at = { id, tenant, part, busy: false, error: null, ...more };
        Dialog.Open(id);
        store.touch();
    }
    function close() {
        at = null;
        Dialog.Close();
    }
    const say = (mine, more) => {
        Object.assign(mine, more);
        store.touch();
    };

    /** One step at a time; what it answers or why it failed belongs to the dialog it began in. */
    async function change(mine, work, failed = said) {
        if (mine.busy) return false;
        say(mine, { busy: true, error: null });
        try {
            await work();
            return true;
        } catch (cause) {
            say(mine, { error: failed(cause) });
            return false;
        } finally {
            say(mine, { busy: false });
        }
    }
    const closeIf = (mine, done) => {
        if (done && at === mine) close();
    };

    const problem = (mine) => (mine.error ? para(mine.error, { color: "status-danger", role: "alert" }) : null);
    const cancel = (mine) => button(T("app.delete.cancel"), close, { ...wide, disabled: mine.busy });

    function add(id, title, size, render) {
        ctx.AddDialog({
            id,
            title,
            size,
            render: (view) => view.Memo(id, `${store.version()}:${id === "rename" || id === "domains" ? editor.Version() : 0}`, () => (at?.id === id ? render(at) : null)),
            onDismiss: () => {
                at = null;
            },
        });
    }

    // ---- Rename

    const rename = (mine) =>
        task.spawn(async () => {
            const { tenant, part } = mine;
            const name = editor.Text().trim();
            if (!validName(name, part.name)) return;
            const done = await change(mine, () => store.ask("rename", { tenant, slug: part.slug, name, site: part.kind === "site" }), () => T("app.rename.failed"));
            closeIf(mine, done);
            if (done) store.refresh();
        });

    add("rename", T("app.rename"), "normal", (mine) => {
        const site = mine.part.kind === "site";
        return dialog({
            title: T(site ? "site.rename.title" : "app.rename.title"),
            body: [
                ui.field({ key: "rename-name", editor, size: "large", w: "full", disabled: mine.busy, label: T(site ? "site.rename.title" : "app.rename.title"), onSubmit: () => rename(mine) }),
                para(T(site ? "site.rename.hint" : "app.rename.hint"), { color: "text-weak" }),
                problem(mine),
            ],
            footer: [
                ui.spacer(),
                button(T("app.rename.cancel"), close, { ...wide, disabled: mine.busy }),
                button(T("app.rename.save"), () => rename(mine), { ...wide, variant: "contrast", loading: mine.busy, disabled: mine.busy || !validName(editor.Text(), mine.part.name) }),
            ],
        });
    });

    // ---- Delete an app

    function warning(part) {
        return [
            T("app.delete.app.workspace", { name: part.name }),
            part.usedBy.length ? T("app.delete.usedBy", { names: part.usedBy.join(", ") }) : null,
            part.directory ? T("app.delete.app.local") : null,
            T("app.delete.app.undo", { days: DELETE_GRACE_DAYS }),
            T("app.delete.app.after"),
            T("app.delete.app.admin"),
        ].filter(Boolean);
    }
    const remove = (mine) =>
        task.spawn(async () => {
            const { tenant, part } = mine;
            const asked = async () => {
                const result = await store.ask("remove", { tenant, slug: part.slug, directory: part.directory });
                mine.refused = result.removed ? null : (result.reason ?? "blocked");
            };
            if (!(await change(mine, asked)) || mine.refused) return;
            closeIf(mine, true);
            if (part.directory) store.closeFolder(part.directory);
            store.refresh();
        });

    add("remove", T("app.delete"), "normal", (mine) => {
        const { part, refused } = mine;
        const manage = () => {
            close();
            store.manage(part.slug);
        };
        return dialog({
            title: T(refused ? "app.delete.kept" : "app.delete.title", { name: part.name }),
            body: [refused ? para(T(deleteRefusal(refused))) : lines(warning(part)), problem(mine)],
            footer: refused
                ? [ui.spacer(), button(T("app.delete.close"), close, wide), button(T("manage.open"), manage, { ...wide, variant: "neutral" })]
                : [ui.spacer(), cancel(mine), button(T("app.delete.confirm"), () => remove(mine), { ...wide, variant: "danger", loading: mine.busy, disabled: mine.busy })],
        });
    });

    // ---- Take a website offline

    add("offline", T("site.offline"), "normal", (mine) => {
        const confirm = () =>
            task.spawn(async () => {
                const { tenant, part } = mine;
                const done = await change(mine, () => store.ask("setOffline", { tenant, slug: part.slug, offline: true }));
                closeIf(mine, done);
                if (done) store.refresh();
            });
        return dialog({
            title: T("site.offline.title", { name: mine.part.name }),
            body: [para(T("site.offline.body")), problem(mine)],
            footer: [ui.spacer(), cancel(mine), button(T("site.offline"), confirm, { ...wide, variant: "contrast", loading: mine.busy, disabled: mine.busy })],
        });
    });

    // ---- The addresses of a website: what to enter where the domain is managed, and how far each one is.

    const domain = (mine, action, name) => change(mine, async () => { mine.site = await store.ask("domain", { tenant: mine.tenant, slug: mine.part.slug, action, domain: name }); });
    const look = (mine) => task.spawn(change, mine, async () => { mine.site = await store.ask("website", { tenant: mine.tenant, slug: mine.part.slug }); });
    const addDomain = (mine) =>
        task.spawn(async () => {
            const name = editor.Text().trim();
            if (name && (await domain(mine, "add", name))) editor.SetText("");
        });

    function copyable(mine, key, label, value) {
        const copy = () => {
            System.CopyText(value);
            say(mine, { copied: key });
        };
        const done = mine.copied === key;
        const text = T(done ? "site.domains.copied" : "site.domains.copy");
        return ui.row({ w: "full", minW: 0, gap: 4, align: "start" }, [
            ui.col({ grow: 1, shrink: true, minW: 0 }, [small(label), ui.text(value, { size: 12, mono: true, wrap: true, selectable: true })]),
            ui.iconButton({ key, icon: done ? "check" : "copy", variant: "ghost-muted", size: "small", label: `${text}: ${label}`, help: text, onPress: copy }),
        ]);
    }

    function waits(mine, one) {
        const records = one.records.map((record, i) =>
            ui.row({ key: `record-${i}`, w: "full", gap: 16, align: "start", pad: 12, radius: 8, fill: "surface-1" }, [
                ui.col({ w: 56 }, [small(T("site.domains.type")), ui.text(record.type, { size: 12, mono: true })]),
                ui.col({ grow: 1, shrink: true, minW: 0, gap: 8 }, [
                    copyable(mine, `${one.domain}-${i}-name`, T("site.domains.recordName"), record.name),
                    copyable(mine, `${one.domain}-${i}-value`, T("site.domains.value"), record.value),
                ]),
            ]),
        );
        return [
            para(T(`site.domains.hint.${one.state}`), { color: "text-weak" }),
            ...records,
            one.checkedAt ? small(T("site.domains.checked", { date: store.when(one.checkedAt) })) : null,
        ];
    }

    function domainRow(mine, one) {
        const { domain: name, state } = one;
        const serving = state === "serving";
        const asking = mine.asking === name;
        const free = mine.site.mayManageDomains && !asking;
        const ask = (asked) => () => say(mine, { asking: asked });
        const off = () =>
            task.spawn(async () => {
                await domain(mine, "remove", name);
                say(mine, { asking: null });
            });
        return ui.col({ key: name, w: "full", gap: 12, pad: 14, radius: 10, border: "border-weak", role: "listitem" }, [
            ui.row({ w: "full", gap: 12, align: "center" }, [
                ui.text(name, { size: 13, weight: "medium", shrink: true, truncate: true }),
                small(T(`site.domains.state.${state}`), { wrap: false, color: serving ? "status-success" : "text-weak" }),
                ui.spacer(),
                free && !serving ? button(T("site.domains.check"), () => task.spawn(domain, mine, "check", name), { key: `check-${name}`, disabled: mine.busy }) : null,
                free ? button(T("site.domains.remove"), ask(name), { key: `remove-${name}`, label: `${T("site.domains.remove")}: ${name}`, disabled: mine.busy }) : null,
            ]),
            asking
                ? box([
                      para(T("site.domains.removeTitle", { domain: name }), { weight: "medium" }),
                      para(T("site.domains.removeBody")),
                      ui.row({ w: "full", gap: 8 }, [ui.spacer(), button(T("app.delete.cancel"), ask(null), { disabled: mine.busy }), button(T("site.domains.remove"), off, { key: "remove-now", variant: "danger", disabled: mine.busy })]),
                  ])
                : null,
            ...(serving ? [] : waits(mine, one)),
        ]);
    }

    function addresses(mine) {
        const { site } = mine;
        const field = ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.field({ key: "domain-name", editor, size: "large", grow: 1, shrink: true, disabled: mine.busy, label: T("site.domains.label"), placeholder: T("site.domains.placeholder"), dir: "ltr", onSubmit: () => addDomain(mine) }),
            button(T("site.domains.add"), () => addDomain(mine), { size: "large", variant: "neutral", disabled: mine.busy || !editor.Text().trim() }),
        ]);
        return [
            para(T(site.domains.length ? "site.domains.always" : "site.domains.none", { address: new URL(site.address).host }), { color: "text-weak" }),
            site.domains.length ? ui.col({ key: "domains", w: "full", gap: 12, role: "list" }, site.domains.map((one) => domainRow(mine, one))) : null,
            site.mayManageDomains ? field : para(T("site.domains.adminsOnly"), { color: "text-weak" }),
        ];
    }

    add("domains", T("site.domains"), "tall", (mine) =>
        dialog({
            title: T("site.domains.of", { name: mine.part.name }),
            body: [...(mine.site ? addresses(mine) : mine.error ? [] : [ui.row({ w: "full", justify: "center", py: 24 }, [spinner(20)])]), problem(mine)],
            footer: [ui.spacer(), !mine.site && mine.error ? button(T("publish.retry"), () => look(mine), wide) : null, button(T("publish.close"), close, { ...wide, variant: "neutral" })],
        }),
    );

    return {
        rename(tenant, part) {
            editor.SetText(part.name);
            open("rename", tenant, part);
            task.defer(() => {
                editor.Focus();
                editor.SelectAll();
            });
        },
        remove: (tenant, part) => open("remove", tenant, part),
        offline: (tenant, part) => open("offline", tenant, part),
        domains(tenant, part) {
            editor.SetText("");
            open("domains", tenant, part);
            look(at);
        },
    };
}

module.exports = { createPartDialogs };
