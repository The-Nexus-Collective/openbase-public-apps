// What stands around a chat: what it changed, its preview and its publishing in the title bar, the
// agent's question before it changes something that existed before, and the words of a new chat.

const ui = require("@opencode/ui");
const { statusOf } = require("./entries.js");
const { appMark, button, kindIcon, para, small, status } = require("./look.js");

/** An element in the title bar is no anchor a menu can find, so its menu opens at a point under the bar's end. */
const TITLEBAR = 40;
const MENU_FROM_RIGHT = 16;

function createChat(ctx, store, preview, publish) {
    const Menu = ctx.GetService("Menu");
    const { T } = store;
    let width = 0;

    async function more(work) {
        const picked = await Menu.OpenAsync({ x: width - MENU_FROM_RIGHT, y: TITLEBAR, align: "end", label: T("publish.more"), items: [{ id: "manage", title: T("manage.open"), icon: "square-arrow-top-right" }] });
        if (picked === "manage") store.manageWork(work);
    }

    function actions(work) {
        const shown = preview.open();
        return ui.row({ gap: 6, align: "center" }, [
            ui.text(work.name, { size: 13, weight: "medium", truncate: true, maxW: 180 }),
            status(store, statusOf(work.parts)),
            button(T("site.preview"), preview.toggle, { variant: shown ? "neutral" : "ghost", pressed: shown, help: T(preview.visited() ? "site.preview.title" : "bundle.view.title") }),
            button(T("publish"), () => publish(work), { variant: "neutral", help: T("publish.title") }),
            ui.iconButton({ key: "chat-more", icon: "outline-dots", size: "small", variant: "ghost-muted", label: T("publish.more"), menuTrigger: true, onPress: () => store.run(() => more(work)) }),
        ]);
    }

    ctx.AddSlot({
        id: "chat-actions",
        at: "titlebar.end",
        order: 0,
        render: (view, props) => {
            const work = props.sessionId ? store.selected() : undefined;
            if (!work?.parts.length) return null;
            return view.Memo("chat-actions", `${store.version()}:${props.sessionId}`, () => actions(work));
        },
    });
    // Only this slot is told how wide the window is.
    ctx.AddSlot({
        id: "measure",
        at: "window.overlay",
        order: 9,
        render: (_view, props) => {
            width = props.width || width;
            return null;
        },
    });

    // ---- The question (ADR 0133). Only the click answers; a message in the chat does not.

    let asked = null;
    function follow() {
        const here = store.current();
        const id = here?.asking && here.asking.chat === store.chat() ? here.asking.question : null;
        if (asked?.id === id) return;
        asked = id ? { id, tenant: here.tenant, question: null, busy: false } : null;
        if (!asked) return;
        const mine = asked;
        store.run(async () => {
            mine.question = await store.ask("question", { tenant: mine.tenant, question: mine.id });
            store.touch();
        });
    }
    store.changed.Connect(follow);

    function answer(mine, allow) {
        mine.busy = true;
        store.touch();
        store.run(async () => {
            try {
                await store.ask("answer", { tenant: mine.tenant, question: mine.id, allow });
            } finally {
                mine.busy = false;
                store.touch();
            }
        });
    }

    function question(mine) {
        const { parts, reason } = mine.question;
        const title = parts.length === 1 ? T("ask.title.one", { name: parts[0].name }) : T("ask.title.many", { count: parts.length });
        const about = (part) => (part.usedBy.length ? T("ask.usedBy", { names: part.usedBy.join(", ") }) : part.live ? T("ask.live") : "");
        return ui.col({ key: "ask", w: "full", mb: 8, pad: 14, gap: 12, radius: 12, fill: "surface-1", border: "border-base", role: "group", label: title }, [
            ui.text(title, { size: 14, weight: "semibold", color: "text-strong", wrap: true }),
            para(reason),
            ui.col({ key: "ask-parts", w: "full", gap: 6, maxH: 200, scrollY: true }, parts.map((part) =>
                ui.row({ key: part.slug, w: "full", gap: 8, align: "center" }, [kindIcon(part.kind), para(part.name, { weight: "medium", wrap: false }), about(part) ? small(about(part), { shrink: true }) : null]),
            )),
            ui.row({ w: "full", gap: 8, align: "center" }, [
                small(T("ask.hint"), { grow: 1, shrink: true }),
                button(T("ask.no"), () => answer(mine, false), { size: "normal", disabled: mine.busy }),
                button(T("ask.yes"), () => answer(mine, true), { size: "normal", variant: "contrast", disabled: mine.busy }),
            ]),
        ]);
    }

    store.addComposerSlot({
        id: "ask",
        at: "composer.before",
        order: 0,
        render: (view, props) => {
            if (!asked?.question || props.sessionId !== store.chat()) return null;
            return view.Memo("ask", store.version(), () => question(asked));
        },
    });

    // ---- A new chat: what it is about, what to expect, and the one beginning that needs its own words.

    store.addComposerSlot({
        id: "draft-heading",
        at: "composer.before",
        order: 1,
        render: (view, props) => {
            if (!props.draft || !store.current()) return null;
            return view.Memo("draft-heading", store.version(), () => {
                const work = store.selected();
                const title = work ? T(work.site ? "draft.site" : "draft.app", { name: work.name }) : T("draft.new");
                return ui.col({ w: "full", gap: 16, pb: 20, align: "center" }, [
                    work ? appMark(store, work.app, work.name, 48) : null,
                    ui.text(title, { size: 22, weight: "medium", color: "text-strong", wrap: true, textAlign: "center", role: "heading" }),
                ]);
            });
        },
    });

    ctx.AddSlot({
        id: "draft-hints",
        at: "new-session.composer.after",
        order: 0,
        render: (view) => {
            if (!store.current() || store.selected()) return null;
            return view.Memo("draft-hints", store.version(), () =>
                ui.row({ w: "full", gap: 16, px: 4, pt: 8, align: "center" }, [
                    small(T("draft.hint"), { grow: 1, shrink: true }),
                    button(T("draft.rebuild"), () => store.begin(T("draft.rebuild.prompt")), { variant: "ghost-muted", icon: "window-cursor" }),
                ]),
            );
        },
    });
}

module.exports = { createChat };
