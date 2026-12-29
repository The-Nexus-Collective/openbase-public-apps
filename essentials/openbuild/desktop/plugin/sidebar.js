// The workspaces above OpenCode's list of chats, and the person below it.

const ui = require("@opencode/ui");
const { buildRefusal } = require("./facts.js");
const { box, button, mark, small, spinner } = require("./look.js");

function addSidebar(ctx, store) {
    const I18n = ctx.GetService("I18n");
    const Layout = ctx.GetService("Layout");
    const Menu = ctx.GetService("Menu");
    const { T } = store;

    const line = /** @type {const} */ ({ w: "full", h: 32, px: 6, gap: 8, align: "center", radius: 6, hover: "surface-hover", role: "button", focusable: true });

    async function options(w) {
        const picked = await Menu.OpenAsync({
            anchorKey: `options-${w.tenant}`,
            label: T("apps.menu"),
            align: "end",
            items: [
                { id: "folder", title: T("workspace.folder"), icon: "folder", enabled: w.phase === "ready" },
                { id: "reload", title: T("apps.reload"), icon: "refresh" },
            ],
        });
        if (picked === "folder") await store.ask("openFolder", { tenant: w.tenant });
        if (picked === "reload") {
            store.refresh();
            await store.ask("refreshWorkspaces");
        }
    }

    function workspace(w, here) {
        const waiting = here ? store.waiting().length : 0;
        const count = waiting ? T("parts.waiting.count", { count: waiting }) : "";
        return ui.row({ ...line, key: w.tenant, selected: here, label: [w.name, count].filter(Boolean).join(", "), help: w.error ?? undefined, onPress: () => store.select(w.tenant) }, [
            mark(w.initials, w.color, 20),
            ui.text(w.name, { size: 13, weight: here ? "medium" : "regular", grow: 1, shrink: true, truncate: true }),
            w.phase === "starting" ? spinner(14) : null,
            w.phase === "failed" ? ui.icon("warning", { size: 14, color: "status-danger" }) : null,
            waiting ? ui.badge({ text: I18n.Number(waiting), help: count }) : null,
            here ? ui.iconButton({ key: `options-${w.tenant}`, icon: "outline-dots", size: "small", variant: "ghost-muted", label: T("apps.menu"), menuTrigger: true, onPress: () => store.run(() => options(w)) }) : null,
        ]);
    }

    function problem(here) {
        if (here?.phase === "failed") {
            return box([small(T("workspace.failed", { workspace: here.name })), here.error ? small(here.error, { size: 11 }) : null, ui.row({}, [button(T("workspace.retry"), () => store.connect(here.tenant), { variant: "neutral" })])], { mt: 8 });
        }
        return store.canStart() ? null : box([small(T(buildRefusal(store.listing().build.reason)))], { mt: 8 });
    }

    function header(state) {
        const here = store.current();
        return ui.col({ w: "full", gap: 2, pb: 8 }, [
            ui.col({ key: "list", w: "full", gap: 2, role: "list", label: T("workspace.choose") }, state.workspaces.map((w) => workspace(w, w.tenant === here?.tenant))),
            ui.row({ ...line, key: "add-workspace", label: T("workspace.add"), disabled: state.busy, onPress: () => store.run(() => store.ask("addWorkspace")) }, [
                ui.box({ w: 20, h: 20, center: true }, [state.busy ? spinner(14) : ui.icon("plus", { size: 16, color: "icon-weak" })]),
                ui.text(T("workspace.add"), { size: 13, color: "text-weak", grow: 1, shrink: true, truncate: true }),
            ]),
            problem(here),
        ]);
    }

    async function account() {
        const picked = await Menu.OpenAsync({
            anchorKey: "person",
            label: T("account.menu"),
            side: "top",
            minWidth: 200,
            items: [{ id: "settings", title: T("account.settings"), icon: "settings-gear" }, { kind: "separator" }, { id: "out", title: T("account.signOut") }],
        });
        if (picked === "settings") Layout.OpenSettings();
        if (picked === "out") await store.ask("signOut");
    }

    const signedIn = (draw) => (view) => {
        const state = store.now();
        return state?.workspaces.length ? view.Memo("sidebar", store.version(), () => draw(state)) : null;
    };
    ctx.AddSlot({ id: "workspaces", at: "sidebar.header", order: 0, render: signedIn(header) });
    ctx.AddSlot({
        id: "account",
        at: "sidebar.footer",
        order: 0,
        render: signedIn(({ person }) =>
            person
                ? // The outermost element of a slot loses its key, and the menu needs it.
                  ui.col({ w: "full" }, [
                      ui.row({ ...line, key: "person", label: `${T("account.menu")}: ${person.name}`, menuTrigger: true, onPress: () => store.run(account) }, [
                          mark(person.initials, person.color, 20, 10),
                          ui.text(person.name, { size: 13, grow: 1, shrink: true, truncate: true }),
                      ]),
                  ])
                : null,
        ),
    });
}

module.exports = { addSidebar };
