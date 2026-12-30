// The preview beside a chat, in a tab of its own: apps in a test environment, as whoever the person
// chooses; a website with test data or, when the person wants that, as its visitors see it. The page on
// screen stays until a newer one is ready.

const ui = require("@opencode/ui");
const { usesApps, waitsFor, withNote } = require("./data.js");
const { previewLinkExpiry, sameCommit } = require("./facts.js");
const { button, centered, para, small, spinner } = require("./look.js");
const { createTrial } = require("./trial.js");

const PANEL = "preview";
/** Renew the link this long before it expires, so an open preview never meets the lock page. */
const RENEW_BEFORE = 60 * 60 * 1000;
const RENEW_AT_LEAST = 15;
/** Look this often for the version the last turn made. */
const BUILT_AGAIN = 5;

function createPreview(ctx, store) {
    const Browser = ctx.GetService("Browser");
    const Embeds = ctx.GetService("Embeds");
    const Layout = ctx.GetService("Layout");
    const Sessions = ctx.GetService("Sessions");
    const Store = ctx.GetService("Store");
    const System = ctx.GetService("System");
    const { T } = store;
    /** Beside a chat the preview opens on its own, until the person closes one. */
    const wanted = Store.Value("preview", true);
    /** Chats whose tab this window has opened or found open already. */
    const begun = new Set();
    let embed = null;
    let creating = false;
    let shownUrl = "";
    /** A ready build to look at. Null is the newest one, which the chat is working toward. */
    let viewing = null;
    let site = null;
    let busy = { chat: undefined, was: false };
    let shown = false;

    const open = () => Boolean(store.chat()) && Layout.PanelState(PANEL, store.chat()) !== "closed";
    const target = () => (viewing ? undefined : store.tryable(store.selected()));
    /** The single website that shows its visitor preview instead. */
    const visited = () => (target() ? undefined : store.selected()?.site);

    const trial = createTrial({
        run: (tenant, whole) => store.ask("tryOut", { tenant, whole }),
        fail: store.fail,
        changed: store.touch,
        spawn: task.spawn,
        later: (seconds, run) => {
            const handle = task.delay(seconds, () => task.spawn(run));
            return () => task.cancel(handle);
        },
        now: () => System.Now(),
    });

    // ---- A website as its visitors see it

    async function renew(mine) {
        const ticket = ++mine.ticket;
        if (mine.timer) task.cancel(mine.timer);
        try {
            const detail = await store.ask("siteDetail", { tenant: mine.tenant, slug: mine.slug });
            if (site !== mine || ticket !== mine.ticket) return;
            const url = detail.previewUrl ?? detail.liveUrl;
            if (url) Object.assign(mine, { url, failed: false });
            else mine.failed = !mine.url;
            const expiry = url && previewLinkExpiry(url);
            if (expiry) mine.timer = task.delay(Math.max(RENEW_AT_LEAST, (expiry - System.Now() - RENEW_BEFORE) / 1000), () => task.spawn(renew, mine));
        } catch {
            if (site !== mine || ticket !== mine.ticket) return;
            mine.failed = !mine.url;
        }
        store.touch();
    }

    /** After a turn: once the version it made is built, the preview shows that one. */
    async function catchUp(mine) {
        const turn = ++mine.turn;
        const { tenant, slug } = mine;
        const head = await store.ask("siteHead", { tenant, slug }).catch(() => null);
        while (site === mine && mine.turn === turn && open()) {
            const detail = await store.ask("siteDetail", { tenant, slug }).catch(() => null);
            const built = detail?.builds?.find((build) => build.isPreview && build.status === "ready");
            if (!head || (built && sameCommit(built.commit, head))) return renew(mine);
            await task.wait(BUILT_AGAIN);
        }
    }

    function siteUrl() {
        if (!site?.url || !viewing) return site?.url;
        try {
            const url = new URL(site.url);
            url.searchParams.set("openbase_build", viewing);
            return url.toString();
        } catch {
            return site.url;
        }
    }

    const address = () => (target() ? trial.url() : siteUrl());

    // ---- The page

    async function show(url) {
        if (url === shownUrl) return;
        shownUrl = url;
        if (embed) return void Embeds.Navigate(embed, url);
        if (creating) return;
        creating = true;
        embed = await Embeds.CreateAsync({ url });
        creating = false;
        // Another address may have come while the page was being made.
        if (shownUrl !== url) Embeds.Navigate(embed, shownUrl);
        store.touch();
    }

    /** Keeps the page in step with the open chat: called whenever something moved. */
    function follow() {
        const chat = store.chat();
        const work = store.selected();
        if (chat && work?.parts.length && !begun.has(chat)) {
            begun.add(chat);
            if (wanted.Get() && !open()) Layout.OpenPanel(PANEL, { sessionId: chat, background: false });
        }
        shown = open();
        trial.look({ target: target(), tenant: store.tenant(), shown, built: Boolean(work?.parts.some((part) => part.built)) });

        const current = shown ? visited() : undefined;
        if (current?.slug !== site?.slug || (site && site.tenant !== store.tenant())) {
            if (site?.timer) task.cancel(site.timer);
            site = current ? { tenant: store.tenant(), slug: current.slug, url: null, failed: false, ticket: 0, turn: 0, timer: null } : null;
            if (site) task.spawn(renew, site);
        }

        // Only the same chat going quiet means that its turn ended; opening another chat does not.
        const was = busy;
        busy = { chat, was: Boolean(chat && Sessions.Get(chat)?.busy) };
        if (was.chat === chat && was.was && !busy.was) {
            if (target()) trial.outdate();
            else if (site) task.spawn(catchUp, site);
        }
        if (site && busy.was) site.turn++;

        // The line above the page says which data it shows, so the page does not.
        const url = withNote(address(), "off");
        if (shown && url) store.run(() => show(url));
    }

    function toggle() {
        const chat = store.chat();
        if (!chat) return;
        begun.add(chat);
        if (open()) Layout.ClosePanel(PANEL, { sessionId: chat });
        else {
            wanted.Set(true);
            Layout.OpenPanel(PANEL, { sessionId: chat });
        }
        store.touch();
    }

    function view(build) {
        viewing = build;
        const chat = store.chat();
        if (chat) Layout.OpenPanel(PANEL, { sessionId: chat });
        if (site) task.spawn(renew, site);
        store.touch();
    }

    // ---- What it draws

    /** OpenCode's browser has what a page needs beyond being looked at: the address, back and forward, phone and desktop sizes. */
    const inBrowser = () =>
        Browser.Available() && ui.iconButton({ key: "browser", icon: "square-arrow-top-right", size: "small", variant: "ghost-muted", label: T("site.preview.browser"), help: T("site.preview.browser"), onPress: () => store.run(() => Browser.OpenAsync({ url: address(), sessionId: store.chat() })) });

    function choices() {
        if (!address()) return null;
        if (!target()) return ui.row({ key: "choices", w: "full", h: 40, px: 8, align: "center", justify: "end" }, [inBrowser()]);
        const [parts, part] = [trial.parts(), trial.part()];
        const people = part?.people ?? [];
        return ui.row({ key: "choices", w: "full", h: 40, px: 8, gap: 8, align: "center" }, [
            parts.length > 1
                ? ui.select({ key: "part", label: T("bundle.view.part"), value: part.slug, options: parts.map((one) => ({ value: one.slug, label: one.name })), onChange: (event) => trial.pick({ slug: event.value }) })
                : null,
            people.length > 1
                ? ui.select({ key: "person", label: T("bundle.view.as"), value: trial.person(), options: people.map((who) => ({ value: who, label: T(`bundle.person.${who}`) })), onChange: (event) => trial.pick({ person: event.value }) })
                : null,
            ui.spacer(),
            ui.iconButton({ key: "again", icon: "outline-reset", size: "small", variant: "ghost-muted", label: T("bundle.view.again"), help: T("bundle.view.again"), disabled: trial.busy(), onPress: () => store.run(trial.start) }),
            inBrowser(),
        ]);
    }

    function pick(data) {
        viewing = null;
        store.chooseData(store.selected().site.slug, data);
    }

    /** Which data the page shows. Only a website has a choice, and real data only once the apps it shows are live. */
    function notice() {
        const website = store.selected()?.site;
        const data = target() ? "test" : usesApps(website) ? "real" : undefined;
        if (!data) return null;
        const line = (title, rest) =>
            ui.row({ key: "data", w: "full", px: 12, py: 6, gap: 10, wrap: true, align: "center", fill: data === "test" ? "status-warning-bg" : "surface-1" }, [small(title, { weight: "medium", color: "text-strong", wrap: false }), ...rest]);
        if (!website) return line(T("data.app"), [small(T("data.hint.app"), { shrink: true })]);
        const waits = waitsFor(store.selected().parts[0]);
        const choice = (id, more) => button(T(`data.${id}`), () => pick(id), { key: `data-${id}`, variant: data === id ? "neutral" : "ghost", pressed: data === id, ...more });
        return line(T("data.with"), [
            ui.row({ role: "group", label: T("data.with"), gap: 4 }, [choice("test"), choice("real", { disabled: waits.length > 0 })]),
            small(T(`data.hint.${data}`), { shrink: true }),
            waits.length ? small(T("data.waits", { names: waits.join(", ") }), { shrink: true }) : null,
        ]);
    }

    /** Stands where the page would, while there is none. */
    function instead() {
        const state = target() ? trial.state() : site?.failed ? "failed" : site && !site.url ? "starting" : "open";
        if (state === "open" && embed && Embeds.State(embed).status !== "error") return null;
        if (state === "starting" || state === "open") return centered([spinner(20), para(T("bundle.view.starting"), { color: "text-weak" })]);
        if (state === "none" || state === "off") return centered([para(T("bundle.view.none"), { color: "text-weak", textAlign: "center", maxW: 320 })]);
        const again = () => {
            shownUrl = "";
            if (target()) store.run(trial.start);
            else if (site) task.spawn(renew, site);
        };
        return centered([para(T("site.preview.failed"), { textAlign: "center", maxW: 320 }), button(T("site.preview.retry"), again, { variant: "neutral" })]);
    }

    const render = () =>
        ui.col({ w: "full", h: "full" }, [choices(), notice(), instead() ?? ui.embed({ key: "page", embed, w: "full", grow: 1, minH: 0, label: T("site.preview") })]);

    store.changed.Connect(follow);
    ctx.GetService("App").RouteChanged.Connect(() => {
        viewing = null;
    });
    Sessions.Changed.Connect(follow);
    Embeds.Changed.Connect(store.touch);
    ctx.FocusChanged.Connect((focused) => {
        if (!focused || !open()) return;
        if (target()) trial.renew();
        else if (site && (site.failed || !site.url)) task.spawn(renew, site);
    });

    return {
        spec: () => ({
            id: PANEL,
            title: T("site.preview"),
            description: "",
            icon: "eye",
            order: 0,
            first: true,
            enabled: () => Boolean(store.selected()?.parts.length),
            render: (view) => {
                // A panel counts as open only some time after it was opened, and nothing tells when.
                if (!shown) task.spawn(follow);
                return view.Memo("preview", store.version(), render);
            },
            onClose: () => {
                wanted.Set(false);
                store.touch();
            },
        }),
        open,
        toggle,
        view,
        viewing: () => viewing,
        visited: () => Boolean(visited()),
    };
}

module.exports = { createPreview };
