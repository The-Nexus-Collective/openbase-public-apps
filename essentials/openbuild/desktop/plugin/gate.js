// What the window shows before a workspace is there: the OpenBase.one sign-in, or an account without a
// workspace. Nothing else of the program is usable until then (source/openbuild.rs).

const ui = require("@opencode/ui");
const { para, small, spinner } = require("./look.js");
const { mark } = require("./made.js");

/** Height of the window's title bar, which stays usable. */
const TITLEBAR = 40;
const POINTS = ["signIn.point.words", "signIn.point.workspace", "signIn.point.credit"];

function addGate(ctx, store) {
    const { T } = store;
    const wide = /** @type {const} */ ({ size: "large", w: "full" });
    const heading = (text) => ui.text(text, { size: 24, weight: "semibold", color: "text-strong", wrap: true, textAlign: "center" });
    const intro = (text) => para(text, { size: 14, lineHeight: 22, color: "text-weak", textAlign: "center" });

    const connecting = (state) => [
        state?.fault ? para(T("error.unavailable"), { color: "text-weak", textAlign: "center" }) : ui.row({ gap: 8, align: "center" }, [spinner(16), para(T("signIn.connecting"), { color: "text-weak" })]),
    ];
    const signIn = (state) => [
        heading(T("signIn.title")),
        intro(T("signIn.description")),
        ui.col({ w: "full", gap: 10 }, POINTS.map((key) =>
            ui.row({ key, w: "full", gap: 12, align: "start", px: 14, py: 12, radius: 10, fill: "surface-1" }, [ui.icon("check", { size: 16, color: "status-success" }), para(T(key), { grow: 1, shrink: true })]),
        )),
        ui.button({ key: "sign-in", text: T("signIn.action"), variant: "contrast", loading: state.busy, disabled: state.busy, ...wide, onPress: () => store.run(() => store.ask("signIn")) }),
        state.busy ? small(T("signIn.waiting"), { textAlign: "center" }) : null,
    ];
    const none = (state) => [
        heading(T("workspace.none.title")),
        intro(T("workspace.none")),
        ui.button({ key: "add-workspace", text: T("workspace.add"), variant: "contrast", loading: state.busy, disabled: state.busy, ...wide, onPress: () => store.run(() => store.ask("addWorkspace")) }),
        ui.button({ key: "sign-out", text: T("account.signOut"), variant: "ghost-muted", ...wide, onPress: () => store.run(() => store.ask("signOut")) }),
    ];

    function gate(state) {
        const body = !state?.known ? connecting(state) : state.signedIn ? none(state) : signIn(state);
        return ui.box({ w: "full", h: "full", pt: TITLEBAR }, [
            ui.col({ w: "full", h: "full", center: true, fill: "bg-base", scrollY: true, px: 24, onPress: () => {} }, [
                ui.col({ w: "full", maxW: 440, gap: 20, align: "center" }, [ui.image({ src: mark, w: 72, h: 72, radius: 18 }), ...body]),
            ]),
        ]);
    }

    ctx.AddSlot({
        id: "gate",
        at: "window.overlay",
        order: 0,
        render: (view, props) => {
            const state = store.now();
            if (state?.workspaces.length) return null;
            return view.Memo("gate", `${store.version()}:${props.width}x${props.height}`, () => gate(state));
        },
    });
}

module.exports = { addGate };
