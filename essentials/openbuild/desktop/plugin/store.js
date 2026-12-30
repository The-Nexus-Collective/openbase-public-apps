// What the screens of one window share: the bridge's commands as promises, the workspace the window
// works in, what that workspace has, and what the open chat works on.

const { dataOf, withNote } = require("./data.js");
const { partsOf, sameFolder, tryableOf, unpublished, workOf, workOn } = require("./entries.js");
const { linkTo } = require("./trial.js");

const SOURCE = "openbase:";
/** Look again this often while a version is being built, and while an agent works or the last look failed. */
const BUILDING_AGAIN = 4;
const BUSY_AGAIN = 20;

const said = (cause) => (cause instanceof Error ? cause.message : String(cause));

function createStore(ctx) {
    const App = ctx.GetService("App");
    const Commands = ctx.GetService("Commands");
    const Contracts = ctx.GetService("Contracts");
    const I18n = ctx.GetService("I18n");
    const Images = ctx.GetService("Images");
    const Layout = ctx.GetService("Layout");
    const Servers = ctx.GetService("Servers");
    const Sessions = ctx.GetService("Sessions");
    const Store = ctx.GetService("Store");
    const System = ctx.GetService("System");
    const Tabs = ctx.GetService("Tabs");
    const Toast = ctx.GetService("Toast");

    const live = Contracts.Use("openbase");
    const chosen = Store.Value("workspace", "");
    /** Websites the person wants to see with real data; all others show test data. */
    const real = Store.Value("previewReal", []);
    const changed = ctx.CreateSignal();
    const waiting = new Map();
    /** Per workspace, what the platform last said it has. */
    const listings = {};
    const icons = {};
    let started = "";
    let followed = "";

    const T = (key, args) => I18n.T(key, args);
    const touch = () => changed.Fire();
    const now = () => (live.State() === "active" ? live.Get() : null);
    /** How far each app's own icon is: a picture that lands draws nothing again by itself. */
    const pictures = () => Object.values(icons).map((icon) => (icon ? Images.State(icon).status : "")).join();
    /** Everything the screens draw from moves this. */
    const version = () => `${live.Generation()}:${changed.Version()}:${App.Locale()}:${pictures()}`;

    /** A moment in the person's language. */
    function when(value) {
        const at = Date.parse(value);
        return Number.isNaN(at) ? value : I18n.Date(at, "monthDayYearTime");
    }
    const either = (items) => (items.length < 2 ? items.join("") : T("either", { items: items.slice(0, -1).join(", "), last: items[items.length - 1] }));

    /** A slot around the message field. OpenCode draws those again only when one is added, not for a signal or `Refresh` as its types say. */
    function addComposerSlot(slot) {
        let added = ctx.AddSlot(slot);
        changed.Connect(() => {
            added.Withdraw();
            added = ctx.AddSlot(slot);
        });
    }

    // ---- The bridge

    function settle() {
        const api = now();
        for (const [id, one] of [...waiting]) {
            const result = api ? api.results[id] : { ok: false, error: T("error.unavailable") };
            if (!result) continue;
            waiting.delete(id);
            api?.taken(id);
            if (result.ok) one.resolve(result.value);
            else one.reject(new Error(result.error));
        }
    }

    /** Runs one bridge command. */
    function ask(op, args) {
        const api = now();
        if (!api) return Promise.reject(new Error(T("error.unavailable")));
        return new Promise((resolve, reject) => {
            waiting.set(api.request(op, args), { resolve, reject });
        });
    }

    const fail = (cause) => void Toast.Error(T("error.title"), said(cause));

    /** Runs what a press started, and tells the person when it did not work. */
    function run(work) {
        task.spawn(async () => {
            try {
                await work();
            } catch (cause) {
                fail(cause);
            }
        });
    }

    // ---- The workspace

    const workspaces = () => now()?.workspaces ?? [];
    const keyOf = (tenant) => `${SOURCE}${tenant}`;
    const named = (tenant) => workspaces().find((w) => w.tenant === tenant);

    function current() {
        const all = workspaces();
        return all.find((w) => w.tenant === chosen.Get()) ?? all.find((w) => w.phase !== "stopped") ?? all[0] ?? null;
    }
    const tenant = () => current()?.tenant;
    const ready = () => current()?.phase === "ready";
    const connect = (id) => run(() => ask("start", { tenant: id }));
    const home = () => void Commands.Run("home");

    function select(id) {
        chosen.Set(id);
        const phase = named(id)?.phase;
        if (phase !== "ready" && phase !== "starting") {
            started = id;
            connect(id);
        }
        follow();
        home();
        touch();
    }

    /** The chosen workspace opens on its own, and the window works with its server once that runs. One that failed waits for the person. */
    function follow() {
        const here = current();
        if (!here) return void (started = followed = "");
        if (here.phase === "stopped" && started !== here.tenant) {
            started = here.tenant;
            connect(here.tenant);
        }
        if (here.phase !== "ready") return void (followed = "");
        if (followed === here.tenant) return;
        followed = here.tenant;
        if (Servers.Current() !== keyOf(here.tenant)) Servers.Connect(keyOf(here.tenant));
    }

    // ---- What it has

    const listing = () => listings[tenant()]?.value;
    const failed = () => Boolean(listings[tenant()]?.failed && !listing());
    function parts() {
        const held = listings[tenant()];
        if (!held?.value) return [];
        const language = App.Locale();
        if (held.partsOf !== held.value || held.language !== language) {
            Object.assign(held, { partsOf: held.value, language, parts: partsOf(held.value, language) });
        }
        return held.parts;
    }

    async function load(id) {
        const held = (listings[id] ??= {});
        // What changed while a look was under way is only in the next one.
        if (held.loading) return void (held.again = true);
        if (held.timer) task.cancel(held.timer);
        Object.assign(held, { loading: true, again: false, timer: null, revision: named(id)?.revision });
        try {
            held.value = await ask("apps", { tenant: id });
            held.failed = false;
        } catch {
            held.failed = true;
        }
        held.loading = false;
        touch();
        if (id !== tenant()) return;
        if (held.again) return void task.spawn(load, id);
        const some = parts();
        const wait = some.some((part) => part.building) ? BUILDING_AGAIN : held.failed || some.some((part) => part.busy) ? BUSY_AGAIN : 0;
        if (wait) held.timer = task.delay(wait, () => refresh());
    }

    function refresh() {
        const id = tenant();
        if (id) task.spawn(load, id);
    }

    /** An app's own icon, once it is here. */
    function icon(sha) {
        const id = tenant();
        const key = `${id} ${sha}`;
        if (icons[key] === undefined) {
            icons[key] = null;
            ask("icon", { tenant: id, sha }).then(
                (src) => {
                    icons[key] = Images.Load(src);
                    touch();
                },
                () => {},
            );
        }
        return icons[key];
    }

    // ---- The open chat

    const route = () => App.Route();
    const chat = () => (route().kind === "session" ? route().sessionId : undefined);

    /** The workspace whose message field is open. Right after a change that can still be the one before. */
    const fieldOf = () => {
        const at = route();
        return ["draft", "session"].includes(at.kind) ? workspaces().find((w) => keyOf(w.tenant) === at.server)?.tenant : undefined;
    };

    /** What the open chat changed: that is what the window shows and publishes. */
    function selected() {
        const at = route();
        if (at.kind !== "session" && at.kind !== "draft") return undefined;
        return workOf(listing(), parts(), { id: at.kind === "session" ? at.sessionId : undefined, directory: at.directory });
    }

    const chatById = (id) => Sessions.Get(id, keyOf(tenant())) ?? undefined;
    const chatTitle = (session) => session.title?.trim() || T("chats.untitled");
    const openChat = (session) => void Tabs.Open({ server: session.serverId, sessionId: session.id, directory: session.directory });

    /** That a chat waits for the person stands beside its name in OpenCode's list. */
    function label() {
        const here = current();
        if (here?.phase !== "ready") return;
        for (const session of Sessions.List({ server: keyOf(here.tenant) })) {
            const waits = here.asking?.chat === session.id;
            Sessions.SetOwner(session.id, waits ? { badge: T("chats.waits") } : undefined);
        }
    }

    // ---- What the person can do

    /** A new chat of the workspace (ADR 0133), which runs in the folder of all its apps. */
    function begin(prompt) {
        const here = current();
        if (here?.folder) Layout.OpenDraft({ serverKey: keyOf(here.tenant), directory: here.folder, prompt });
    }

    // OpenCode starts a new chat in the person's home folder, which the bridge refuses: a workspace's
    // chats live in its own folder.
    function settleDraft() {
        const at = route();
        const here = current();
        if (at.kind !== "draft" || here?.phase !== "ready" || !here.folder) return;
        if (at.server === keyOf(here.tenant) && (sameFolder(at.directory, here.folder) || at.directory?.startsWith(`${here.folder}/`))) return;
        begin();
    }

    const manage = (slug, path) =>
        run(async () => {
            System.OpenExternal(await ask("manage", { tenant: tenant(), slug, path }));
        });

    /** The page of an app or website on OpenBase.one: people, data, history. */
    function manageWork(work) {
        const slugs = work.parts.map((part) => part.slug);
        if (slugs.length > 1) manage(slugs[0], `/apps/manage/parts/${slugs.join("~")}`);
        else if (slugs[0]) manage(slugs[0], work.site?.managePath);
    }

    /** What is live, as people use it: a website at its address, an app inside OpenBase.one. */
    const openLive = (slug, url, path = `/apps/${slug}`) => (url ? System.OpenExternal(url) : manage(slug, path));

    // ---- Which data a website's preview shows

    const nameOfPart = (slug) => `${tenant()} ${slug}`;
    const chosenData = (slug) => (real.Get().includes(nameOfPart(slug)) ? "real" : "test");
    function chooseData(slug, data) {
        const others = real.Get().filter((name) => name !== nameOfPart(slug));
        real.Set(data === "real" ? [...others, nameOfPart(slug)] : others);
        touch();
    }
    const previewData = (part) => dataOf(part, part && chosenData(part.slug));
    const tryable = (work) => tryableOf(work, work?.site && chosenData(work.site.slug));

    /** The newest version in the person's browser, live or not: what the preview beside a chat shows, without a chat. */
    async function openPreview(part) {
        const id = tenant();
        const target = tryable(workOn(part));
        let url;
        if (target) url = linkTo(await ask("tryOut", { tenant: id, whole: target.whole }), part.slug);
        else {
            const site = await ask("siteDetail", { tenant: id, slug: part.slug });
            url = withNote(site.previewUrl ?? site.liveUrl, App.Locale());
        }
        if (!url) throw new Error(T("site.preview.failed"));
        System.OpenExternal(url);
    }

    /** Closes the chats open on a folder that was just deleted. */
    function closeFolder(folder) {
        const leaving = sameFolder(route().directory, folder);
        for (const tab of Tabs.List()) if (sameFolder(tab.directory, folder)) Tabs.Close(tab.id);
        if (leaving) home();
    }

    // ---- What moves it

    /** The window speaks the language of the person's account (`language` in OpenCode's names). */
    function speak() {
        const api = now();
        if (api?.signedIn && api.language && api.language !== App.Locale()) Commands.Run(`openbuild.language.${api.language}`);
    }

    function heard() {
        settle();
        speak();
        follow();
        settleDraft();
        const here = current();
        const held = here && listings[here.tenant];
        if (here && (!held || (held.revision !== here.revision && !held.loading))) refresh();
        touch();
    }
    live.Changed.Connect(heard);
    changed.Connect(label);
    App.RouteChanged.Connect((at) => {
        // A chat of another workspace (a notification, a restored tab) makes that workspace the current one.
        const there = at.kind === "session" && workspaces().find((w) => keyOf(w.tenant) === at.server);
        if (there && there.tenant !== tenant()) {
            chosen.Set(there.tenant);
            follow();
        }
        settleDraft();
        if (at.kind === "home") refresh();
        touch();
    });
    Sessions.Changed.Connect(label);
    // Access, and what others changed, may be different after this window was in the background.
    ctx.FocusChanged.Connect((focused) => {
        if (!focused || !now()?.signedIn) return;
        refresh();
        ask("refreshWorkspaces").catch(() => {});
    });

    return {
        T, when, either, version, touch, changed, addComposerSlot, now, ask, run, fail,
        workspaces, current, tenant, ready, connect, select, home,
        listing, failed, parts, refresh, icon,
        waiting: () => unpublished(parts()),
        isAdmin: () => listing()?.overview?.viewer.isAdmin === true,
        canStart: () => listing()?.build.canStart ?? true,
        language: () => App.Locale(), route, chat, fieldOf, selected, chatById, chatTitle, openChat,
        begin, manage, manageWork, openLive, openPreview, previewData, chooseData, tryable, closeFolder, heard,
        chatAbout: (part) => begin(T("chats.about", { name: part.name })),
    };
}

module.exports = { createStore, said };
