// Settings: the account, and what OpenBuild is and whose program it is. OpenCode's own page about
// itself, with its licence, trademark and third-party notices, stands below it.

const ui = require("@opencode/ui");
const { button, para, small } = require("./look.js");
const { mark, opencode } = require("./made.js");

const CONTRIBUTORS = "https://github.com/anomalyco/opencode/graphs/contributors";

/** @returns {Array<() => SettingsPageSpec>} */
function settingsPages(ctx, store) {
    const App = ctx.GetService("App");
    const I18n = ctx.GetService("I18n");
    const System = ctx.GetService("System");
    const { T } = store;
    /** What the program keeps under its own name (source/openbuild.rs); this copy is for the switch. */
    const technical = ctx.GetService("Store").Value("technical", false);
    const turn = (event) => {
        const on = event.checked === true;
        ctx.GetService("Commands").Run(on ? "openbuild.technical.on" : "openbuild.technical.off");
        technical.Set(on);
        store.touch();
    };
    const link = (text, href) => ({ text, href, color: "text-interactive" });
    const linked = (segments, props) => ui.rich(segments, { size: 13, lineHeight: 20, wrap: true, w: "full", onLink: (event) => System.OpenExternal(event.href), ...props });
    const faint = /** @type {const} */ ({ size: 12, lineHeight: 18, color: "text-weak" });

    const about = () =>
        ui.col({ w: "full", gap: 20 }, [
            ui.row({ gap: 14, align: "center" }, [
                ui.image({ src: mark, w: 64, h: 64, radius: 16 }),
                ui.col({ gap: 2 }, [ui.text(T("settings.title"), { size: 18, weight: "semibold", color: "text-strong" }), small(App.Version, { selectable: true })]),
            ]),
            ui.col({ w: "full", maxW: 460, gap: 8 }, [para(T("about.description")), linked([{ text: `${T("about.platform")} ` }, link("openbase.one", "https://openbase.one")])]),
            ui.col({ w: "full", maxW: 460, gap: 4 }, [
                linked([{ text: `${T("about.opencode", { version: opencode })} ` }, link("opencode.ai", "https://opencode.ai")], faint),
                linked([link(T("about.contributors"), CONTRIBUTORS)], faint),
                small(T("about.license")),
                small(T("about.trademark")),
            ]),
        ]);

    return [
        () => ({ id: "openbuild", title: T("settings.title"), icon: "cube", about: true, render: (view) => view.Memo("about", store.version(), about) }),
        () => ({
            id: "account",
            title: T("account.title"),
            page: "general",
            entries: [{ id: "account", title: T("account.title") }, { id: "language", title: T("language.title") }, { id: "technical", title: T("technical.title") }],
            render: (view) =>
                view.Memo("account", store.version(), () =>
                    ui.settingsList({}, [
                        ui.settingsRow(
                            { id: "account", title: store.now()?.person?.name ?? T("account.title"), description: T(store.now()?.signedIn ? "account.signedIn" : "account.signedOut") },
                            button(T("account.signOut"), () => store.run(() => store.ask("signOut")), { variant: "neutral" }),
                        ),
                        ui.settingsRow(
                            { id: "language", title: T("language.title"), description: T("language.description") },
                            small(I18n.Locale().name, { wrap: false }),
                        ),
                        ui.settingsRow(
                            { id: "technical", title: T("technical.title"), description: T("technical.description") },
                            ui.switch({ key: "technical-on", label: T("technical.title"), checked: technical.Get(), onChange: turn }),
                        ),
                    ]),
                ),
        }),
    ];
}

module.exports = { settingsPages };
