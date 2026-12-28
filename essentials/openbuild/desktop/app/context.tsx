import { createContext, createEffect, createMemo, createResource, createSignal, on, onCleanup, untrack, useContext, type ParentProps } from "solid-js"
import { useNavigate } from "@solidjs/router"
import type { SessionInfo } from "@opencode/client/promise"
import { SessionMessage } from "@opencode/schema/session-message"
import {
  openBuildBridge,
  type AppListing,
  type BridgeWorkspace,
  type GoLiveResult,
  type OpenBuildBridge,
  type SiteDetail,
} from "@opencode/gui-plugins/openbase/store"
import {
  onOpenBuildPreviewBlocked,
  onOpenBuildPreviewCheck,
  openBuildPreviewBlocked,
  openBuildPreviewCheck,
  setOpenBuildPreviewBlocked,
  setOpenBuildSiteBrowser,
} from "@opencode/gui-plugins/openbase/browser-gate"
import { usePlatform } from "@/runtime/platform/platform"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"
import { useLayout } from "@/shell/state/layout"
import { useTabs } from "@/shell/tabs/tabs"
import { createProjectSessionActions } from "@/shell/tabs/project-sessions"
import { arrange, type AppEntry } from "./entries"
import { t } from "./text"
import { createTrial } from "./trial"

export type { AppEntry } from "./entries"

const CURRENT_KEY = "openbuild.workspace"
const SITE_PREVIEW_KEY = "openbuild.sitePreview"
/** Renew the embed link this long before it expires, so an open preview never hits the lock page. */
const PREVIEW_RENEW_BEFORE_MS = 60 * 60 * 1000
const CHATS_LIMIT = 30

function loadSitePreviewOpen(): boolean {
  try {
    const raw = localStorage.getItem(SITE_PREVIEW_KEY)
    if (raw === null) return true
    return raw === "1" || raw === "true"
  } catch {
    return true
  }
}

/** Expiry of the embed token in a preview URL, or null when the URL carries none. */
function previewLinkExpiry(url: string): number | null {
  try {
    const token = new URL(url).searchParams.get("openbase_preview")
    const payload = token?.split(".")[1]
    if (!payload) return null
    const padded = payload.replace(/-/g, "+").replace(/_/g, "/")
    const json = JSON.parse(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4))) as { exp?: unknown }
    return typeof json.exp === "number" ? json.exp * 1000 : null
  } catch {
    return null
  }
}

function stored(): string | undefined {
  try {
    return localStorage.getItem(CURRENT_KEY) ?? undefined
  } catch {
    return undefined
  }
}

const folderKey = (path: string) => path.replace(/[\\/]+$/, "").replaceAll("\\", "/")

function sameFolder(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && folderKey(a) === folderKey(b)
}

function createOpenBuild(bridge: OpenBuildBridge) {
  const global = useGlobal()
  const layout = useLayout()
  const tabs = useTabs()
  const navigate = useNavigate()
  const sessions = createProjectSessionActions()
  const platform = usePlatform()

  const workspaces = () => bridge.state()?.workspaces ?? []
  const [chosen, setChosen] = createSignal(stored())
  const current = createMemo<BridgeWorkspace | undefined>(() => {
    const list = workspaces()
    return list.find((w) => w.tenant === chosen()) ?? list.find((w) => w.phase !== "stopped") ?? list[0]
  })

  const connOf = (tenant: string) =>
    global.servers.list().find((conn) => ServerConnection.key(conn) === bridge.serverKey(tenant))
  const conn = createMemo(() => {
    const ws = current()
    return ws ? connOf(ws.tenant) : undefined
  })
  const key = createMemo(() => {
    const c = conn()
    return c ? ServerConnection.key(c) : undefined
  })
  const server = createMemo(() => {
    const k = key()
    return k ? global.serverCtx(k) : undefined
  })
  const ready = () => current()?.phase === "ready" && !!server()

  // The chosen workspace opens on its own; one that failed waits for the person to try again.
  createEffect(
    on(
      () => current()?.tenant,
      (tenant) => {
        const ws = current()
        if (tenant && ws?.phase === "stopped") void bridge.connect(tenant)
      },
    ),
  )

  const select = (tenant: string) => {
    setChosen(tenant)
    try {
      localStorage.setItem(CURRENT_KEY, tenant)
    } catch {
      // The choice lasts for this window only.
    }
    const ws = workspaces().find((w) => w.tenant === tenant)
    if (ws && ws.phase !== "ready" && ws.phase !== "starting") void bridge.connect(tenant)
    navigate("/")
  }

  // A chat of another workspace (a notification, a restored tab) makes that workspace the current one.
  createEffect(
    on(
      () => layout.route(),
      (route) => {
        if (route.type !== "session") return
        const ws = untrack(workspaces).find((w) => bridge.serverKey(w.tenant) === route.server)
        if (ws && ws.tenant !== untrack(current)?.tenant) setChosen(ws.tenant)
      },
    ),
  )

  // Access may have changed in the browser while this window was in the background.
  const onFocus = () => void bridge.refreshWorkspaces().catch(() => undefined)
  window.addEventListener("focus", onFocus)
  onCleanup(() => window.removeEventListener("focus", onFocus))

  const [reload, setReload] = createSignal(0)
  const refresh = () => setReload((n) => n + 1)

  // A refresh of the workspace rail alone need not reload every app in the selected workspace.
  const activeTenant = createMemo(() => current()?.tenant)
  const revision = createMemo(() => current()?.revision)
  const [listing] = createResource(
    () => {
      const tenant = activeTenant()
      return tenant ? { tenant, revision: revision(), reload: reload() } : undefined
    },
    async (input): Promise<AppListing & { tenant: string }> => ({ ...(await bridge.apps(input.tenant)), tenant: input.tenant }),
  )
  // The last listing stays while the next loads; another workspace's never shows.
  const apps = createMemo(() => {
    if (listing.error) return undefined
    const list = listing.latest
    return list && list.tenant === current()?.tenant ? list : undefined
  })
  const appsFailed = () => !!listing.error && !apps()

  const entries = createMemo(() => arrange(apps()))
  /** Whether one entry builds apps and websites alike, and several of them stand under one name. */
  const together = () => apps()?.bundlesAvailable === true

  const directory = createMemo(() => {
    const route = layout.route()
    if (route.type === "draft") {
      const tab = tabs.store.find((item) => item.type === "draft" && item.draftID === route.draftID)
      return tab?.type === "draft" ? tab.directory : undefined
    }
    if (route.type === "session") return global.serverCtx(route.server)?.data.session.get(route.sessionId)?.location.directory
    return undefined
  })

  const [opening, setOpening] = createSignal<string>()
  // An app's folder made a moment ago belongs to it before the next listing says so.
  const [made, setMade] = createSignal<Record<string, string>>({})
  const selected = createMemo(() => {
    const dir = directory()
    const all = [...entries().building, ...entries().published, ...entries().sites]
    const madeKey = dir ? made()[folderKey(dir)] : undefined
    return (
      all.find((entry) => sameFolder(entry.directory, dir)) ??
      all.find((entry) => entry.folders.some((folder) => sameFolder(folder, dir))) ??
      all.find((entry) => entry.key === madeKey) ??
      all.find((entry) => entry.key === opening())
    )
  })

  const [sitePreviewOpen, setSitePreviewOpen] = createSignal(loadSitePreviewOpen())
  const rememberPreviewOpen = (open: boolean) => {
    setSitePreviewOpen(open)
    try {
      localStorage.setItem(SITE_PREVIEW_KEY, open ? "1" : "0")
    } catch {
      // Preference lasts for this window only.
    }
  }
  /** Fresh embed address from the last site detail. The listing keeps the address from when the window loaded. */
  const [previewLink, setPreviewLink] = createSignal<string | null>(null)
  const [previewFailed, setPreviewFailed] = createSignal(false)
  const [previewBlocked, setPreviewBlocked] = createSignal(openBuildPreviewBlocked())
  const [previewCheck, setPreviewCheck] = createSignal(openBuildPreviewCheck())
  const [previewReloadToken, setPreviewReloadToken] = createSignal(0)
  /** A ready build to look at. Null keeps the newest ready build, which is the one the chats are working toward. */
  const [viewingBuild, setViewingBuild] = createSignal<string | null>(null)
  let previewRefreshTimers: ReturnType<typeof setTimeout>[] = []
  let previewRenewTimer: ReturnType<typeof setTimeout> | undefined
  let previewFetch = 0
  let previewRecoveries = 0

  const clearPreviewRefreshTimers = () => {
    for (const timer of previewRefreshTimers) clearTimeout(timer)
    previewRefreshTimers = []
  }

  const clearPreviewRenewTimer = () => {
    if (previewRenewTimer) clearTimeout(previewRenewTimer)
    previewRenewTimer = undefined
  }

  const bumpPreviewReload = () => setPreviewReloadToken((n) => n + 1)

  const schedulePreviewRenew = (url: string) => {
    clearPreviewRenewTimer()
    const expiry = previewLinkExpiry(url)
    if (!expiry) return
    const wait = expiry - Date.now() - PREVIEW_RENEW_BEFORE_MS
    previewRenewTimer = setTimeout(() => {
      previewRenewTimer = undefined
      if (!sitePreviewOpen() || !selected()?.site) return
      void reopenPreview()
    }, Math.max(15_000, wait))
  }

  /** Loads a new preview link. The page already on screen stays until the new address is ready. */
  const refreshPreviewLink = async () => {
    const site = selected()?.site
    const ws = current()
    if (!site || !ws) return false
    const ticket = ++previewFetch
    try {
      const detail = await bridge.siteDetail(ws.tenant, site.slug)
      if (ticket !== previewFetch || selected()?.site?.slug !== site.slug) return false
      const next = detail.previewUrl ?? detail.liveUrl
      if (!next) {
        if (!previewLink()) setPreviewFailed(true)
        return false
      }
      setPreviewLink(next)
      setPreviewFailed(false)
      schedulePreviewRenew(next)
      return true
    } catch {
      if (ticket !== previewFetch) return false
      if (!previewLink()) setPreviewFailed(true)
      return false
    }
  }

  /** Opens the current preview again with a newly issued link. */
  const reopenPreview = async () => {
    rememberPreviewOpen(true)
    if (previewFailed()) previewRecoveries = 0
    const ok = await refreshPreviewLink()
    if (ok) bumpPreviewReload()
    else if (!previewLink() || previewBlocked()) setPreviewFailed(true)
  }

  const toggleSitePreview = () => {
    if (selected()?.bundle) return void toggleBundlePreview()
    if (!sitePreviewOpen()) {
      void reopenPreview()
      return
    }
    if (previewFailed() || previewBlocked()) {
      previewRecoveries = 0
      void reopenPreview()
      return
    }
    rememberPreviewOpen(false)
  }

  createEffect(
    on(
      () => selected()?.site?.slug,
      () => setViewingBuild(null),
      { defer: true },
    ),
  )

  function sitePreviewHref(): string | null {
    const site = selected()?.site
    if (!site) return null
    const base = previewLink()
    if (!base) return null
    const token = previewReloadToken()
    const build = viewingBuild()
    if (!token && !build) return base
    try {
      const url = new URL(base)
      if (token) url.searchParams.set("ob_preview", String(token))
      if (build) url.searchParams.set("openbase_build", build)
      return url.toString()
    } catch {
      return base
    }
  }

  const viewBuild = (deploymentId: string | null) => {
    setViewingBuild(deploymentId)
    previewRecoveries = 0
    void reopenPreview()
  }

  /** The preview stands beside a chat, so a chat that has not begun has none yet. */
  const bundleShown = () => sitePreviewOpen() && layout.route().type === "session"
  const trial = createTrial({
    bundle: () => selected()?.bundle,
    tenant: activeTenant,
    shown: bundleShown,
    built: () => {
      const inside = new Set(selected()?.bundle?.parts.map((part) => part.slug))
      const list = apps()
      return !!list && [...list.apps, ...list.sites].some((single) => inside.has(single.slug) && (single.published || single.hasPreview))
    },
    run: (tenant, bundle) => bridge.tryBundle(tenant, bundle),
    fail: (cause) => bridge.fail(cause),
  })

  createEffect(() => {
    if (selected()?.bundle) {
      const show = bundleShown()
      setOpenBuildSiteBrowser({ show, url: show ? (trial.url() ?? null) : null, fresh: true })
      return
    }
    const url = sitePreviewHref()
    const show = !!sitePreviewOpen() && !!selected()?.site
    setOpenBuildSiteBrowser({ show, url: show ? url : null })
  })
  onCleanup(() => {
    clearPreviewRenewTimer()
    setOpenBuildSiteBrowser({ show: false, url: null })
    setOpenBuildPreviewBlocked(false)
  })

  createEffect(() => {
    const stop = onOpenBuildPreviewBlocked(() => setPreviewBlocked(openBuildPreviewBlocked()))
    onCleanup(stop)
  })
  createEffect(() => {
    const stop = onOpenBuildPreviewCheck(() => setPreviewCheck(openBuildPreviewCheck()))
    onCleanup(stop)
  })

  // A lock page or a reload without the embed cookie: issue a new link once, then offer Erneut öffnen.
  createEffect(
    on(previewCheck, () => {
      if (!sitePreviewOpen() || !selected()?.site) return
      if (!untrack(previewBlocked)) {
        previewRecoveries = 0
        return
      }
      if (previewRecoveries >= 1) {
        setPreviewFailed(true)
        return
      }
      previewRecoveries += 1
      void reopenPreview()
    }),
  )

  const resumePreview = () => {
    if (selected()?.bundle) return trial.renew()
    if (!sitePreviewOpen() || !selected()?.site) return
    if (previewBlocked() || previewFailed()) {
      previewRecoveries = 0
      void reopenPreview()
      return
    }
    const link = previewLink()
    const expiry = link ? previewLinkExpiry(link) : null
    if (!link || (expiry != null && expiry - Date.now() <= PREVIEW_RENEW_BEFORE_MS)) void reopenPreview()
  }
  const onPreviewVisible = () => {
    if (document.visibilityState === "visible") resumePreview()
  }
  window.addEventListener("focus", resumePreview)
  document.addEventListener("visibilitychange", onPreviewVisible)
  onCleanup(() => {
    window.removeEventListener("focus", resumePreview)
    document.removeEventListener("visibilitychange", onPreviewVisible)
  })

  createEffect(
    on(
      () => [selected()?.site?.slug, sitePreviewOpen(), current()?.tenant] as const,
      ([slug, open]) => {
        if (!slug || !open) return
        previewRecoveries = 0
        void refreshPreviewLink().then((ok) => {
          if (ok) bumpPreviewReload()
        })
      },
    ),
  )

  const sameCommit = (build: string, head: string) => {
    if (build.length < 7 || head.length < 7) return false
    const left = build.toLowerCase()
    const right = head.toLowerCase()
    return left.startsWith(right) || right.startsWith(left)
  }

  const previewShowsHead = async () => {
    const site = selected()?.site
    const ws = current()
    if (!site || !ws) return false
    const head = await siteHead(site.slug)
    if (!head) return false
    try {
      const detail = await bridge.siteDetail(ws.tenant, site.slug)
      const preview = detail.builds?.find((row) => row.isPreview && row.status === "ready")
      return !!preview && sameCommit(preview.commit, head)
    } catch {
      return false
    }
  }

  const startPreviewRefresh = () => {
    clearPreviewRefreshTimers()
    void reopenPreview()
    const tick = () => {
      if (!sitePreviewOpen() || !selected()?.site) return
      void previewShowsHead().then((ready) => {
        if (!sitePreviewOpen() || !selected()?.site) return
        void reopenPreview()
        if (!ready) previewRefreshTimers.push(setTimeout(tick, 5_000))
      })
    }
    previewRefreshTimers.push(setTimeout(tick, 4_000))
  }

  const siteSessionBusy = createMemo(() => {
    if (!sitePreviewOpen() || !selected()?.site) return false
    const route = layout.route()
    if (route.type !== "session") return false
    const ctx = server()
    if (!ctx) return false
    const session = ctx.data.session.get(route.sessionId)
    if (!session || !sameFolder(session.location.directory, selected()?.directory)) return false
    return ctx.data.session.status(route.sessionId) === "running"
  })

  const bundleSessionBusy = createMemo(() => {
    const entry = selected()
    const route = layout.route()
    const ctx = server()
    if (!entry?.bundle || route.type !== "session" || !ctx) return undefined
    return ctx.data.session.status(route.sessionId) === "running" ? `${entry.key} ${route.sessionId}` : ""
  })

  // Only the same chat going quiet means that its turn ended; opening another chat does not.
  createEffect(
    on(bundleSessionBusy, (busy, prev) => {
      const entry = selected()
      const route = layout.route()
      if (prev && busy === "" && entry && route.type === "session" && prev === `${entry.key} ${route.sessionId}`) trial.outdate()
    }),
  )

  createEffect(
    on(siteSessionBusy, (busy, prev) => {
      if (prev === true && busy === false) startPreviewRefresh()
      if (busy) clearPreviewRefreshTimers()
    }),
  )

  createEffect(
    on(
      () => selected()?.site?.slug,
      () => {
        clearPreviewRefreshTimers()
        clearPreviewRenewTimer()
        setPreviewLink(null)
        setPreviewFailed(false)
        previewRecoveries = 0
      },
    ),
  )

  const routeKey = () => {
    const route = layout.route()
    return route.type === "session" ? route.sessionId : route.type === "draft" ? route.draftID : route.type
  }

  const [chats] = createResource(
    () => {
      const dirs = selected()?.folders
      const ctx = server()
      const ws = current()
      return dirs?.length && ctx && ws ? { dirs, ctx, revision: ws.revision, route: routeKey() } : undefined
    },
    // A server that is still starting has no chats yet; a rejected list must not reach the window's error page.
    (input): Promise<SessionInfo[]> =>
      Promise.all(
        input.dirs.map((directory) =>
          input.ctx.sdk.api.session
            .list({ directory, parentID: null, limit: CHATS_LIMIT, order: "desc" })
            .then((result) => result.data.filter((session) => !session.time.archived))
            .catch((): SessionInfo[] => []),
        ),
      ).then((lists) => (lists.length === 1 ? lists[0]! : lists.flat().sort((a, b) => b.time.updated - a.time.updated).slice(0, CHATS_LIMIT))),
  )

  const fail = (cause: unknown) => bridge.fail(cause)

  const openChat = (session: SessionInfo) => {
    const c = conn()
    if (c) sessions.openProjectSession(c, session.location.directory, session)
  }

  const newChat = (dir: string, prompt?: string) => {
    const k = key()
    server()?.projects.touch(dir)
    if (k) void tabs.newDraft({ server: k, directory: dir }, prompt)
  }

  const openFolder = async (dir: string) => {
    const ctx = server()
    if (!ctx) return
    const latest = await ctx.sdk.api.session
      .list({ directory: dir, parentID: null, limit: 1, order: "desc" })
      .then((result) => result.data.find((session) => !session.time.archived))
      .catch(() => undefined)
    if (latest) openChat(latest)
    else newChat(dir)
  }

  /** The entry's folder on this computer, fetched or made when it has none yet. */
  const folderOf = async (tenant: string, entry: AppEntry): Promise<string | undefined> => {
    if (entry.directory) return entry.directory
    const slug = entry.app?.slug ?? entry.site?.slug
    const folder = entry.bundle
      ? await bridge.openBundle(tenant, entry.bundle.id, entry.bundle.name)
      : slug
        ? await bridge.openApp(tenant, slug, Boolean(entry.site))
        : undefined
    if (!folder) return undefined
    setMade((known) => ({ ...known, [folderKey(folder.directory)]: entry.key }))
    refresh()
    return folder.directory
  }

  const open = async (entry: AppEntry, how: "latest" | "new" = "latest") => {
    const ws = current()
    if (!ws || !ready()) return
    setOpening(entry.key)
    try {
      const dir = await folderOf(ws.tenant, entry)
      if (!dir) return
      if (how === "new") newChat(dir)
      else await openFolder(dir)
    } catch (cause) {
      fail(cause)
    } finally {
      setOpening(undefined)
    }
  }

  /**
   * A new website through OpenWebsite: create, clone, open the first chat.
   * `briefing` is stored on the site and sent as the first message when present.
   * Throws so the dialog can keep the form open and show the error.
   */
  const newSite = async (input: { name: string; briefing?: string }) => {
    const ws = current()
    const ctx = server()
    const k = key()
    if (!ws || !ctx || !k) throw new Error("Workspace not ready")
    const language = bridge.state()?.language || "en"
    const site = await bridge.newSite(ws.tenant, {
      name: input.name.trim(),
      language,
      ...(input.briefing?.trim() ? { briefing: input.briefing.trim() } : {}),
    })
    refresh()
    const { directory: dir } = await bridge.openApp(ws.tenant, site.slug, true)
    setMade((known) => ({ ...known, [folderKey(dir)]: `site:${site.slug}` }))
    refresh()
    const text = input.briefing?.trim()
    if (!text) {
      newChat(dir)
      return site
    }
    ctx.projects.touch(dir)
    const created = ctx.data.session.create({ location: { directory: dir } })
    await created.request
    const tab = tabs.addSessionTab({ server: k, sessionId: created.id })
    tabs.select(tab)
    await ctx.data.session.prompt({ sessionID: created.id, id: SessionMessage.ID.create(), delivery: "steer", text })
    return site
  }

  /** Installs OpenWebsite, then reloads the listing so the new-website dialog can open. */
  const installOpenWebsite = async () => {
    const ws = current()
    if (!ws) throw new Error("Workspace not ready")
    await bridge.installOpenWebsite(ws.tenant)
    const next = await bridge.apps(ws.tenant)
    refresh()
    if (next.sitesAvailable !== true && !(next.sites?.length)) throw new Error(t("site.openWebsite.installFailed"))
  }

  /** Begins the chat the preview stands beside, when the person has written nothing yet. */
  const toggleBundlePreview = async () => {
    const dir = directory()
    const ctx = server()
    const k = key()
    if (layout.route().type === "session") return rememberPreviewOpen(!sitePreviewOpen())
    if (!dir || !ctx || !k) return
    try {
      rememberPreviewOpen(true)
      ctx.projects.touch(dir)
      const created = ctx.data.session.create({ location: { directory: dir } })
      await created.request
      tabs.select(tabs.addSessionTab({ server: k, sessionId: created.id }))
    } catch (cause) {
      fail(cause)
    }
  }

  /** Something new: its folder, and its first chat with the person's description, sent at once. */
  const newApp = async (description?: string) => {
    const ws = current()
    const ctx = server()
    const k = key()
    if (!ws || !ctx || !k) return
    try {
      const { directory: dir } = together() ? await bridge.newBundle(ws.tenant) : await bridge.newApp(ws.tenant)
      refresh()
      const text = description?.trim()
      if (!text) return newChat(dir)
      ctx.projects.touch(dir)
      const created = ctx.data.session.create({ location: { directory: dir } })
      await created.request
      const tab = tabs.addSessionTab({ server: k, sessionId: created.id })
      tabs.select(tab)
      await ctx.data.session.prompt({ sessionID: created.id, id: SessionMessage.ID.create(), delivery: "steer", text })
    } catch (cause) {
      fail(cause)
    }
  }

  const manage = async (slug: string, path?: string) => {
    const ws = current()
    if (!ws) return
    try {
      platform.openExternal(await bridge.manage(ws.tenant, slug, path))
    } catch (cause) {
      fail(cause)
    }
  }

  const manageBundle = async (bundle: string) => {
    const ws = current()
    if (!ws) return
    try {
      platform.openExternal(await bridge.manageBundle(ws.tenant, bundle))
    } catch (cause) {
      fail(cause)
    }
  }

  /** Names several apps and websites as one, and answers with its id. */
  const createBundle = async (name: string, parts: readonly string[]): Promise<string> => {
    const ws = current()
    if (!ws) throw new Error("Workspace not ready")
    const { bundle } = await bridge.createBundle(ws.tenant, name, parts)
    refresh()
    return bundle.id
  }

  const changeBundle = async (bundle: string, change: { name?: string; add?: string; remove?: string }) => {
    const ws = current()
    if (!ws) throw new Error("Workspace not ready")
    await bridge.changeBundle(ws.tenant, bundle, change)
    if ((change.add || change.remove) && selected()?.bundle?.id === bundle) trial.outdate()
    refresh()
  }

  const dissolveBundle = async (bundle: string) => {
    const ws = current()
    if (!ws) throw new Error("Workspace not ready")
    await bridge.dissolveBundle(ws.tenant, bundle)
    refresh()
  }

  const siteDetail = async (slug: string): Promise<SiteDetail | undefined> => {
    const ws = current()
    if (!ws) return
    try {
      return await bridge.siteDetail(ws.tenant, slug)
    } catch (cause) {
      fail(cause)
      return
    }
  }

  const goLive = async (
    slug: string,
    input?: { deploymentId?: string; legalPagesConfirmed?: boolean; appContractsConfirmed?: boolean },
  ): Promise<GoLiveResult | undefined> => {
    const ws = current()
    if (!ws) return
    try {
      const result = await bridge.goLive(ws.tenant, slug, input)
      setViewingBuild(null)
      refresh()
      return result
    } catch (cause) {
      fail(cause)
      return
    }
  }

  const rollback = async (slug: string): Promise<{ liveUrl: string | null } | undefined> => {
    const ws = current()
    if (!ws) return
    try {
      const result = await bridge.rollback(ws.tenant, slug)
      refresh()
      return result
    } catch (cause) {
      fail(cause)
      return
    }
  }

  const siteHead = async (slug: string): Promise<string | null> => {
    const ws = current()
    if (!ws) return null
    try {
      return await bridge.siteHead(ws.tenant, slug)
    } catch {
      return null
    }
  }

  const siteSubjects = async (slug: string, commits: readonly string[]): Promise<Record<string, string>> => {
    const ws = current()
    if (!ws || commits.length === 0) return {}
    try {
      const rows = await bridge.siteSubjects(ws.tenant, slug, commits)
      return Object.fromEntries(rows.map((row) => [row.commit, row.subject]))
    } catch {
      return {}
    }
  }

  /** Closes the chats open on a folder that was just deleted. */
  const closeFolder = (folder: string) => {
    const k = key()
    const ids = (server()?.data.session.list() ?? [])
      .filter((session) => sameFolder(session.location.directory, folder))
      .map((session) => session.id)
    if (k && ids.length) tabs.removeSessions({ server: k, directory: folder, sessionIDs: ids })
    const open = tabs.store
    for (let index = open.length - 1; index >= 0; index--) {
      const tab = open[index]
      if (tab?.type === "draft" && sameFolder(tab.directory, folder)) tabs.removeTab(index)
    }
    if (sameFolder(directory(), folder)) navigate("/")
  }

  const reveal = (directory: string) => {
    const ws = current()
    if (!ws) return
    void bridge.reveal(ws.tenant, directory).catch(fail)
  }

  const rename = async (tenant: string, slug: string, name: string) => {
    await bridge.rename(tenant, slug, name)
    if (tenant === current()?.tenant) refresh()
  }

  const remove = (entry: AppEntry) => {
    const ws = current()
    if (!ws) return Promise.resolve({ removed: false, reason: "blocked" })
    return bridge.remove(ws.tenant, { directory: entry.directory, slug: entry.app?.slug }).then((result) => {
      if (result.removed && entry.directory) {
        try {
          closeFolder(entry.directory)
        } catch {
          // The folder is already gone; the list reload drops the row either way.
        }
      }
      if (result.removed) refresh()
      return result
    })
  }

  return {
    bridge,
    together,
    trial,
    bundleShown,
    manage,
    manageBundle,
    createBundle,
    changeBundle,
    dissolveBundle,
    siteDetail,
    goLive,
    rollback,
    siteHead,
    siteSubjects,
    viewingBuild,
    viewBuild,
    sitePreviewOpen,
    toggleSitePreview,
    previewFailed,
    reopenPreview,
    reveal,
    rename,
    remove,
    workspaces,
    current,
    routeKey,
    select,
    ready,
    server,
    apps,
    appsFailed,
    opening,
    entries,
    refresh: () => {
      refresh()
      void bridge.refreshWorkspaces().catch(bridge.fail)
    },
    selected,
    chats,
    open,
    openChat,
    newChat,
    newApp,
    newSite,
    installOpenWebsite,
    home: () => navigate("/"),
  }
}

export type OpenBuild = ReturnType<typeof createOpenBuild>

const context = createContext<OpenBuild>()

export function OpenBuildProvider(props: ParentProps) {
  const bridge = openBuildBridge()
  if (!bridge) return props.children
  return <context.Provider value={createOpenBuild(bridge)}>{props.children}</context.Provider>
}

export function useOpenBuild(): OpenBuild | undefined {
  return useContext(context)
}
