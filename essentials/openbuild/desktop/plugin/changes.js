// What is not live yet, each with when, and the chat it came from or who asked for it.

const ui = require("@opencode/ui");
const { told } = require("./facts.js");
const { button, para, small } = require("./look.js");

/** As many as a person reads at a glance; an app that never went live has every version since it began. */
const AT_FIRST = 5;

function origin(store, change, onLeave) {
    // The chat may have run on another computer.
    const chat = change.mine && change.chat ? store.chatById(change.chat) : undefined;
    if (!chat) return small(change.mine ? store.T("changes.mine") : change.by);
    const open = () => {
        onLeave?.();
        store.openChat(chat);
    };
    return ui.box({ key: `chat-${change.at}`, role: "link", focusable: true, cursor: "pointer", shrink: true, onPress: open }, [
        small(store.chatTitle(chat), { color: "text-interactive", truncate: true, wrap: false }),
    ]);
}

/** @param {{ changes: any[], label: string, all: boolean, onAll: () => void, onLeave?: () => void }} what */
function changesList(store, what) {
    const { changes, label, all, onAll, onLeave } = what;
    const { said, unnamed } = told(changes);
    const shown = all ? said : said.slice(0, AT_FIRST);
    return ui.col({ w: "full", gap: 8, role: "list", label }, [
        ...shown.map((change, i) =>
            ui.col({ key: `change-${i}`, w: "full", role: "listitem" }, [
                para(change.what.join(" · ")),
                ui.row({ w: "full", gap: 6 }, [small(store.when(change.at), { wrap: false }), origin(store, change, onLeave)]),
            ]),
        ),
        shown.length < said.length ? ui.row({}, [button(store.T("changes.more", { count: said.length - shown.length }), onAll, { variant: "ghost-muted" })]) : null,
        unnamed ? small(store.T("changes.unnamed", { count: unnamed })) : null,
    ]);
}

module.exports = { changesList };
