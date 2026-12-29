// The rail every OpenBase.one program has at its left edge: the workspaces, and the person below them. It
// stays when the panel beside it is closed (source edit "The rail" in sync.sh puts `window.right` there).

const ui = require("@opencode/ui");
const { mark, spinner } = require("./look.js");

const WIDTH = 64;
const SIZE = 40;

/** @param {any} children */
const badge = (children) => ui.box({ pin: { right: -2, bottom: -2 }, w: 16, h: 16, radius: 8, center: true, fill: "bg-weak" }, children);

function addRail(ctx, store) {
    const Layout = ctx.GetService("Layout");
    const Menu = ctx.GetService("Menu");
    const { T } = store;

    function workspace(w, here) {
        const words = { starting: T("workspace.starting", { workspace: w.name }), failed: T("workspace.failed", { workspace: w.name }) };
        const label = words[w.phase] ?? w.name;
        return ui.box({ key: `row-${w.tenant}`, w: WIDTH, h: SIZE, center: true, hoverGroup: true, role: "listitem" }, [
            ui.box({ pin: { left: 0, top: (SIZE - (here ? 24 : 12)) / 2 }, w: 4, h: here ? 24 : 12, corners: [0, 2, 2, 0], fill: "text-strong", revealOnHover: !here }, []),
            ui.box({ key: w.tenant, w: SIZE, h: SIZE, radius: here ? 12 : SIZE / 2, role: "button", selected: here, focusable: true, label, help: w.name, helpSide: "right", onPress: () => store.select(w.tenant) }, [
                ui.box({ opacity: here ? 1 : 0.7 }, [mark(w.initials, w.color, SIZE, here ? 12 : SIZE / 2)]),
                w.phase === "starting" ? badge([spinner(12)]) : null,
                w.phase === "failed" ? badge([ui.box({ w: 8, h: 8, radius: 4, fill: "status-danger" }, [])]) : null,
            ]),
        ]);
    }

    const add = (busy) =>
        ui.box({ key: "add-workspace", w: SIZE, h: SIZE, radius: 12, center: true, border: "border-base", hover: "surface-hover", role: "button", focusable: true, disabled: busy, label: T("workspace.add"), help: T("workspace.add"), helpSide: "right", onPress: () => store.run(() => store.ask("addWorkspace")) }, [
            busy ? spinner(16) : ui.icon("plus", { size: 16, color: "icon-base" }),
        ]);

    async function account(person) {
        const picked = await Menu.OpenAsync({
            anchorKey: "person",
            label: T("account.menu"),
            side: "right",
            align: "end",
            minWidth: 220,
            items: [
                { kind: "group", title: person.name },
                { id: "settings", title: T("account.settings"), icon: "settings-gear" },
                { kind: "separator" },
                { id: "out", title: T("account.signOut") },
            ],
        });
        if (picked === "settings") Layout.OpenSettings();
        if (picked === "out") await store.ask("signOut");
    }

    const me = (person) =>
        ui.box({ key: "person", w: 32, h: 32, radius: 16, role: "button", focusable: true, menuTrigger: true, label: `${T("account.menu")}: ${person.name}`, help: person.name, helpSide: "right", onPress: () => store.run(() => account(person)) }, [
            mark(person.initials, person.color, 32, 16),
        ]);

    function rail({ workspaces, person, busy }) {
        const here = store.current()?.tenant;
        return ui.col({ w: WIDTH, h: "full", align: "center", pb: 12, gap: 12 }, [
            ui.col({ key: "workspaces", w: "full", grow: 1, shrink: true, minH: 0, scrollY: true, align: "center", gap: 8, py: 4 }, [
                ui.col({ key: "list", w: "full", align: "center", gap: 8, role: "list", label: T("workspace.choose") }, workspaces.map((w) => workspace(w, w.tenant === here))),
                add(busy),
            ]),
            person ? me(person) : null,
        ]);
    }

    ctx.AddSlot({
        id: "rail",
        at: "window.right",
        order: 0,
        render: (view) => {
            const state = store.now();
            return state?.workspaces.length ? view.Memo("rail", store.version(), () => rail(state)) : null;
        },
    });
}

module.exports = { addRail };
