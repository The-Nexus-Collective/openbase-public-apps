// The panel beside the rail: the current workspace's name with its menu, above OpenCode's list of its chats.

const ui = require("@opencode/ui");
const { buildRefusal } = require("./facts.js");
const { box, button, small } = require("./look.js");

function addSidebar(ctx, store) {
    const I18n = ctx.GetService("I18n");
    const Menu = ctx.GetService("Menu");
    const { T } = store;

    async function options(w) {
        const picked = await Menu.OpenAsync({
            anchorKey: "workspace-menu",
            label: T("apps.menu"),
            minWidth: 220,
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

    function name(w) {
        const waiting = store.waiting().length;
        return ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.row({ key: "workspace-menu", h: 32, px: 8, gap: 4, shrink: true, align: "center", radius: 6, hover: "surface-hover", role: "button", focusable: true, menuTrigger: true, label: `${w.name}, ${T("apps.menu")}`, onPress: () => store.run(() => options(w)) }, [
                ui.text(w.name, { size: 15, weight: "semibold", color: "text-strong", shrink: true, truncate: true }),
                ui.icon("chevron-down", { size: 16, color: "icon-weak" }),
            ]),
            waiting ? ui.badge({ text: I18n.Number(waiting), help: T("parts.waiting.count", { count: waiting }) }) : null,
        ]);
    }

    function problem(w) {
        if (w.phase === "failed") {
            return box([small(T("workspace.failed", { workspace: w.name })), w.error ? small(w.error, { size: 11 }) : null, ui.row({}, [button(T("workspace.retry"), () => store.connect(w.tenant), { variant: "neutral" })])], { mt: 4 });
        }
        return store.canStart() ? null : box([small(T(buildRefusal(store.listing().build.reason)))], { mt: 4 });
    }

    ctx.AddSlot({
        id: "workspace",
        at: "sidebar.header",
        order: 0,
        render: (view) => {
            const here = store.current();
            return here ? view.Memo("workspace", store.version(), () => ui.col({ w: "full", gap: 4, pb: 4 }, [name(here), problem(here)])) : null;
        },
    });
}

module.exports = { addSidebar };
