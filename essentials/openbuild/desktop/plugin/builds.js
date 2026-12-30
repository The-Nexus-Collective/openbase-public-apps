// The versions of the website a chat works on, beside that chat: look at one, make it live, or go back
// to the one that was live before.

const ui = require("@opencode/ui");
const { working } = require("./facts.js");
const { button, dialog, para, small } = require("./look.js");
const { said } = require("./store.js");

const LOOK_AGAIN = 8;
const STATES = { queued: "site.build.queued", building: "site.build.building", ready: "site.build.ready", failed: "site.build.failed" };
const CHECKS = { readyBuild: "site.checklist.readyBuild", ownDomain: "site.checklist.ownDomain", legalPages: "site.checklist.legalPages" };

function createBuilds(ctx, store, preview) {
    const Dialog = ctx.GetService("Dialog");
    const { T } = store;
    /** The website the panel shows. */
    let shown = null;
    let asked = null;

    const site = () => store.selected()?.site;

    async function load(mine) {
        const { tenant, slug } = mine;
        const detail = await store.ask("siteDetail", { tenant, slug });
        if (shown !== mine) return;
        Object.assign(mine, { detail, error: "" });
        store.touch();
        const commits = (detail.builds ?? []).map((build) => build.commit).filter((commit) => commit.length >= 7);
        const [head, subjects] = await Promise.all([
            store.ask("siteHead", { tenant, slug }).catch(() => null),
            commits.length ? store.ask("siteSubjects", { tenant, slug, commits }).catch(() => []) : [],
        ]);
        Object.assign(mine, { head, subjects: Object.fromEntries(subjects.map((row) => [row.commit, row.subject])) });
        store.touch();
    }
    async function look(mine) {
        try {
            await load(mine);
        } catch (cause) {
            const error = said(cause);
            if (shown === mine && mine.error !== error) store.fail(cause);
            mine.error = error;
        }
    }
    /** Looks for as long as the panel shows this website. */
    async function watch(mine) {
        while (shown === mine && mine.drawn) {
            mine.drawn = false;
            store.touch();
            await look(mine);
            await task.wait(LOOK_AGAIN);
        }
        if (shown === mine) shown = null;
    }
    function follow(current) {
        const tenant = store.tenant();
        if (shown?.slug === current.slug && shown.tenant === tenant) return void (shown.drawn = true);
        shown = { tenant, slug: current.slug, name: current.name, detail: null, head: null, subjects: {}, error: "", drawn: true };
        task.spawn(watch, shown);
    }

    // ---- Make live, and roll back

    function ask(id, more) {
        asked = { tenant: shown.tenant, slug: shown.slug, name: shown.name, detail: shown.detail, busy: false, error: null, ...more };
        Dialog.Open(id);
        store.touch();
    }
    const close = () => {
        asked = null;
        Dialog.Close();
    };
    async function change(mine, work) {
        if (mine.busy) return;
        Object.assign(mine, { busy: true, error: null });
        store.touch();
        try {
            await work();
            preview.view(null);
            store.refresh();
            if (shown?.slug === mine.slug) task.spawn(look, shown);
        } catch (cause) {
            mine.error = said(cause);
        }
        mine.busy = false;
        store.touch();
    }
    const add = (id, title, render) =>
        ctx.AddDialog({ id, title, size: "normal", render: (view) => view.Memo(id, store.version(), () => (asked ? render(asked) : null)), onDismiss: () => void (asked = null) });
    const problem = (mine) => (mine.error ? para(mine.error, { color: "status-danger", role: "alert" }) : null);

    add("go-live", T("site.builds.live"), (mine) => {
        const manage = () => {
            close();
            store.manage(mine.slug, mine.detail?.managePath);
        };
        if (mine.result) {
            return dialog({
                title: T("site.goLive.done", { name: mine.name }),
                body: [mine.result.liveUrl ? para(mine.result.liveUrl, { selectable: true }) : null, mine.result.withoutOwnDomain ? para(T("site.goLive.withoutDomain"), { color: "text-weak" }) : null],
                footer: [ui.spacer(), button(T("publish.close"), close, { size: "normal" }), button(T("manage.open"), manage, { size: "normal", variant: "neutral" })],
            });
        }
        const go = () =>
            task.spawn(change, mine, async () => {
                mine.result = await store.ask("goLive", { tenant: mine.tenant, slug: mine.slug, deploymentId: mine.build, legalPagesConfirmed: mine.legal });
            });
        const legal = (event) => {
            mine.legal = event.checked === true;
            store.touch();
        };
        return dialog({
            title: T("site.goLive.chosen.ask", { name: mine.name }),
            body: [
                para(T("site.goLive.chosen.hint")),
                ui.col({ w: "full", gap: 6 }, (mine.detail?.checklist ?? []).map((row) =>
                    ui.row({ key: row.item, gap: 8, align: "center" }, [ui.icon(row.done ? "check" : "outline-dots", { size: 14, color: row.done ? "status-success" : "icon-weaker" }), para(CHECKS[row.item] ? T(CHECKS[row.item]) : row.item)]),
                )),
                ui.checkbox({ key: "legal", text: T("site.goLive.confirmLegal"), checked: mine.legal, disabled: mine.busy, onChange: legal }),
                problem(mine),
            ],
            footer: [ui.spacer(), button(T("publish.cancel"), close, { size: "normal", disabled: mine.busy }), button(T("publish"), go, { size: "normal", variant: "contrast", loading: mine.busy, disabled: mine.busy })],
        });
    });

    add("roll-back", T("site.builds.rollback"), (mine) => {
        const back = () =>
            task.spawn(async () => {
                await change(mine, () => store.ask("rollback", { tenant: mine.tenant, slug: mine.slug }));
                if (!mine.error && asked === mine) close();
            });
        return dialog({
            title: T("site.builds.rollback.ask"),
            body: [para(T("site.builds.rollback.hint")), problem(mine)],
            footer: [ui.spacer(), button(T("publish.cancel"), close, { size: "normal", disabled: mine.busy }), button(T("site.builds.rollback"), back, { size: "normal", variant: "contrast", loading: mine.busy, disabled: mine.busy })],
        });
    });

    // ---- The panel

    function row(mine, build) {
        const { builds } = mine.detail;
        const viewed = preview.viewing() ? preview.viewing() === build.id : build.isPreview;
        const marks = [
            build.isLive ? "site.builds.liveMark" : null,
            build.isPreview ? "site.preview" : null,
            working(builds, build, mine.head) ? "site.builds.working" : null,
            viewed && build.status === "ready" ? "site.builds.shown" : null,
        ].filter(Boolean);
        return ui.col({ key: build.id, w: "full", gap: 4, px: 8, py: 8, radius: 8, hover: "surface-hover", role: "listitem" }, [
            ui.row({ w: "full", gap: 8, align: "center" }, [ui.text(build.commit.slice(0, 7) || T("site.builds"), { size: 12, mono: true }), ui.spacer(), small(STATES[build.status] ? T(STATES[build.status]) : build.status, { wrap: false })]),
            mine.subjects[build.commit] ? small(mine.subjects[build.commit], { color: "text-base", maxLines: 2 }) : null,
            small(store.when(build.createdAt), { size: 11 }),
            marks.length ? ui.row({ w: "full", gap: 4, wrap: true }, marks.map((key) => ui.badge({ key, text: T(key), variant: key === "site.builds.liveMark" ? "success" : "neutral" }))) : null,
            build.error ? small(build.error, { size: 11, maxLines: 2 }) : null,
            build.status === "ready"
                ? ui.row({ w: "full", gap: 4, pt: 4 }, [
                      button(T("site.builds.view"), () => preview.view(build.isPreview ? null : build.id), { key: `view-${build.id}` }),
                      build.isLive ? null : button(T("site.builds.live"), () => ask("go-live", { build: build.id, legal: false }), { key: `live-${build.id}`, variant: "neutral" }),
                  ])
                : null,
        ]);
    }

    function render(current) {
        const mine = shown?.slug === current.slug ? shown : null;
        const builds = mine?.detail?.builds ?? [];
        return ui.col({ w: "full", h: "full", scrollY: true, pad: 8, gap: 4 }, [
            mine?.detail?.published ? ui.row({ w: "full", px: 4 }, [ui.spacer(), button(T("site.builds.rollback"), () => ask("roll-back"))]) : null,
            ...(builds.length ? builds.map((build) => row(mine, build)) : [para(T("site.builds.empty"), { color: "text-weak", pad: 8 })]),
        ]);
    }

    return {
        id: "builds",
        spec: () => ({
            id: "builds",
            title: T("site.builds"),
            description: "",
            icon: "clock",
            order: 1,
            enabled: () => Boolean(site()),
            render: (view) => {
                const current = site();
                if (!current) return null;
                follow(current);
                return view.Memo("builds", `${store.version()}:${current.slug}`, () => render(current));
            },
        }),
    };
}

module.exports = { createBuilds };
