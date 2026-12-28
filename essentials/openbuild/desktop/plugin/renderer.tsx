import { showToast } from "@opencode/ui/toast"
import { createEffect, Show } from "solid-js"
import { Server, SettingsPage, type Plugin, type ServerEntry, type ServerState } from "@opencode/plugin/gui"
import { OpenBase, type BridgeWorkspace } from "./contract"
import { provideOpenBuildBridge, WORKSPACE_PICKER_KEY } from "./store"
import { OPENBUILD_TECHNICAL_KEY, openBuildTechnical } from "./view"
import type definition from "./index"

const LANGUAGE_KEY = "opencode.global.dat:language"
const APPLIED_KEY = "openbuild.language"
const START_TIMEOUT_MS = 120_000

function serverState(phase: BridgeWorkspace["phase"]): ServerState {
  if (phase === "ready") return "ready"
  if (phase === "starting") return "starting"
  if (phase === "failed") return "failed"
  return "stopped"
}

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  if (!ctx.desktop) return
  const bridge = ctx.main(OpenBase)
  const state = () => bridge.state()
  const workspaces = () => state()?.workspaces ?? []

  const fail = (cause: unknown) =>
    showToast({
      variant: "error",
      title: ctx.t("error.title"),
      description: cause instanceof Error ? cause.message : String(cause),
    })

  const run = (action: () => Promise<unknown>) => {
    void Promise.try(action).catch(fail)
  }

  createEffect(() => {
    const snapshot = state()
    if (snapshot?.busy) sessionStorage.setItem(WORKSPACE_PICKER_KEY, "1")
    else if (snapshot?.running && !snapshot.signedIn) sessionStorage.removeItem(WORKSPACE_PICKER_KEY)
  })

  // The person's language is their OpenBase.one setting: the app follows it whenever it changes there, and keeps a
  // language the person picks here until then.
  createEffect(() => {
    const language = state()?.language
    if (!language || localStorage.getItem(APPLIED_KEY) === language) return
    localStorage.setItem(APPLIED_KEY, language)
    if (ctx.locale.locale() === language) return
    localStorage.setItem(LANGUAGE_KEY, JSON.stringify({ locale: language }))
    location.reload()
  })

  // Resolves once the workspace's server is ready, false when it could not start.
  const connect = (tenant: string) =>
    new Promise<boolean>((resolve) => {
      const started = Date.now()
      const check = () => {
        const workspace = workspaces().find((w) => w.tenant === tenant)
        if (workspace?.phase === "ready") return resolve(true)
        if (workspace?.phase === "failed" || Date.now() - started > START_TIMEOUT_MS) return resolve(false)
        setTimeout(check, 250)
      }
      bridge.start({ tenant }).then(check, () => resolve(false))
    })

  const entry = (workspace: BridgeWorkspace): ServerEntry => ({
    id: workspace.tenant,
    name: workspace.name,
    label: ctx.t("server.label"),
    state: serverState(workspace.phase),
    listed: true,
    http: workspace.phase === "ready" && workspace.url ? { url: workspace.url, password: workspace.password } : undefined,
    connect: () => connect(workspace.tenant),
    remove: () => bridge.stop({ tenant: workspace.tenant }),
  })

  ctx.add(Server, () => ({ ready: state() !== undefined, order: 0, entries: workspaces().map(entry) }))

  provideOpenBuildBridge({
    state,
    t: (key, params) => ctx.t(key, params),
    serverKey: (tenant) => `${ctx.id}:${tenant}`,
    signIn: () => bridge.signIn(),
    addWorkspace: () => bridge.addWorkspace(),
    refreshWorkspaces: () => bridge.refreshWorkspaces(),
    signOut: () => bridge.signOut(),
    connect,
    openApp: (tenant, slug, site) => bridge.openApp({ tenant, slug, site }),
    apps: (tenant) => bridge.apps({ tenant }),
    canDictate: (tenant) => bridge.canDictate({ tenant }),
    transcribe: (tenant, audio, durationMs) => bridge.transcribe({ tenant, audio, durationMs }),
    icon: (tenant, sha) => bridge.icon({ tenant, sha }),
    manage: (tenant, slug, path) => bridge.manage({ tenant, slug, path }),
    siteDetail: (tenant, slug) => bridge.siteDetail({ tenant, slug }),
    goLive: (tenant, slug, input) => bridge.goLive({ tenant, slug, ...input }),
    rollback: (tenant, slug) => bridge.rollback({ tenant, slug }),
    siteHead: (tenant, slug) => bridge.siteHead({ tenant, slug }),
    siteSubjects: (tenant, slug, commits) =>
      bridge.siteSubjects({ tenant, slug, commits: [...commits] }).then((rows) => rows.map((row) => ({ ...row }))),
    newBundle: (tenant) => bridge.newBundle({ tenant }),
    openBundle: (tenant, bundle, name) => bridge.openBundle({ tenant, bundle, name }),
    createBundle: (tenant, name, parts) => bridge.createBundle({ tenant, name, parts: [...parts] }),
    changeBundle: (tenant, bundle, change) => bridge.changeBundle({ tenant, bundle, ...change }),
    dissolveBundle: (tenant, bundle) => bridge.dissolveBundle({ tenant, bundle }),
    tryOut: (tenant, whole) => bridge.tryOut({ tenant, whole }),
    review: (tenant, whole) => bridge.review({ tenant, whole }),
    publish: (tenant, whole, read) => bridge.publish({ tenant, whole, read }),
    takeBack: (tenant, whole, release) => bridge.takeBack({ tenant, whole, release }),
    manageBundle: (tenant, bundle) => bridge.manageBundle({ tenant, bundle }),
    reveal: (tenant, directory) => bridge.reveal({ tenant, directory }),
    rename: (tenant, slug, name) => bridge.rename({ tenant, slug, name }),
    remove: (tenant, input) => bridge.remove({ tenant, ...input }),
    openFolder: (tenant) => bridge.openFolder({ tenant }),
    fail,
  })

  ctx.add(SettingsPage, {
    id: "openbase",
    page: "general",
    get title() {
      return ctx.t("settings.title")
    },
    get entries() {
      return [
        { id: "settings-openbuild-technical", title: ctx.t("technical.title") },
        { id: "settings-openbuild-account", title: ctx.t("account.title") },
      ]
    },
    render: () => (
      <ctx.ui.SettingsSection title={ctx.t("settings.title")}>
        <ctx.ui.SettingsRow
          id="settings-openbuild-technical"
          title={ctx.t("technical.title")}
          description={ctx.t("technical.description")}
        >
          <ctx.ui.Switch
            label={ctx.t("technical.title")}
            hideLabel
            checked={openBuildTechnical()}
            onChange={(checked) => {
              localStorage.setItem(OPENBUILD_TECHNICAL_KEY, checked ? "1" : "0")
              location.reload()
            }}
          />
        </ctx.ui.SettingsRow>
        <ctx.ui.SettingsRow
          id="settings-openbuild-account"
          title={ctx.t("account.title")}
          description={ctx.t(state()?.signedIn ? "account.signedIn" : "account.signedOut")}
        >
          <Show
            when={state()?.signedIn}
            fallback={
              <ctx.ui.Button variant="neutral" busy={state()?.busy} onClick={() => run(() => bridge.signIn())}>
                {ctx.t("signIn.action")}
              </ctx.ui.Button>
            }
          >
            <ctx.ui.Button variant="danger" onClick={() => run(() => bridge.signOut())}>
              {ctx.t("account.signOut")}
            </ctx.ui.Button>
          </Show>
        </ctx.ui.SettingsRow>
      </ctx.ui.SettingsSection>
    ),
  })
}

export default setup
