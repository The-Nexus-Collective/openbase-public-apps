import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import path from "node:path"
import { createInterface } from "node:readline"
import { Option, Schema } from "effect"
import { powerSaveBlocker } from "electron"
import type { Plugin } from "@opencode/plugin/gui/main"
import { AppListing, BridgePerson, BridgeWorkspace, BuildableBundle, BuildableSite, BundleTrial, Dictation, Directory, GoLiveResult, OpenBase, Removal, SiteDetail, type BridgeState } from "./contract"

const StateLine = Schema.Struct({
  type: Schema.Literal("state"),
  signedIn: Schema.Boolean,
  person: Schema.optional(BridgePerson),
  busy: Schema.Boolean,
  language: Schema.String,
  workspaces: Schema.Array(BridgeWorkspace),
})

const ReplyLine = Schema.Struct({
  type: Schema.Literal("reply"),
  id: Schema.Number,
  ok: Schema.Boolean,
  value: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.String),
})

const Line = Schema.fromJsonString(Schema.Union([StateLine, ReplyLine]))

type Command =
  | { readonly op: "signIn" | "addWorkspace" | "refreshWorkspaces" | "signOut" }
  | { readonly op: "start" | "stop" | "newApp" | "openFolder" | "apps" | "canDictate" | "installOpenWebsite" | "newBundle"; readonly tenant: string }
  | { readonly op: "newSite"; readonly tenant: string; readonly name: string; readonly language: string; readonly briefing?: string }
  | { readonly op: "transcribe"; readonly tenant: string; readonly audio: string; readonly durationMs: number }
  | { readonly op: "openApp"; readonly tenant: string; readonly slug: string; readonly site?: boolean }
  | { readonly op: "siteDetail"; readonly tenant: string; readonly slug: string }
  | { readonly op: "manage"; readonly tenant: string; readonly slug: string; readonly path?: string }
  | {
      readonly op: "goLive"
      readonly tenant: string
      readonly slug: string
      readonly deploymentId?: string
      readonly legalPagesConfirmed?: boolean
      readonly appContractsConfirmed?: boolean
    }
  | { readonly op: "rollback"; readonly tenant: string; readonly slug: string }
  | { readonly op: "siteHead"; readonly tenant: string; readonly slug: string }
  | { readonly op: "siteSubjects"; readonly tenant: string; readonly slug: string; readonly commits: readonly string[] }
  | { readonly op: "openBundle"; readonly tenant: string; readonly bundle: string; readonly name: string }
  | { readonly op: "createBundle"; readonly tenant: string; readonly name: string; readonly parts: readonly string[] }
  | {
      readonly op: "changeBundle"
      readonly tenant: string
      readonly bundle: string
      readonly name?: string
      readonly add?: string
      readonly remove?: string
    }
  | { readonly op: "dissolveBundle" | "tryBundle" | "manageBundle"; readonly tenant: string; readonly bundle: string }
  | { readonly op: "reveal"; readonly tenant: string; readonly directory: string }
  | { readonly op: "rename"; readonly tenant: string; readonly slug: string; readonly name: string }
  | { readonly op: "remove"; readonly tenant: string; readonly directory?: string; readonly slug?: string }
  | { readonly op: "icon"; readonly tenant: string; readonly sha: string }

type Pending = { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }

/** Where the desktop app keeps OpenBuild's parts: the bridge, Node, the openbase CLI and git. */
function resources() {
  const own = process.env.OPENBUILD_RESOURCES
  if (own) return own
  const packaged = (process as { resourcesPath?: string }).resourcesPath ?? ""
  return path.join(packaged, "openbuild")
}

const setup: Plugin.MainSetup = (ctx) => {
  const dir = resources()
  const windows = process.platform === "win32"
  const bridge = path.join(dir, windows ? "openbuild-bridge.exe" : "openbuild-bridge")
  const opencode = process.env.OPENBUILD_OPENCODE ?? path.join(path.dirname(dir), windows ? "opencode-cli.exe" : "opencode-cli")
  const pending = new Map<number, Pending>()
  const state: { value: BridgeState } = {
    value: { running: false, signedIn: false, busy: false, language: "en", workspaces: [] },
  }
  const run: { child?: ChildProcessWithoutNullStreams; next: number; stopped: boolean; delay: number } = {
    next: 1,
    stopped: false,
    delay: 1000,
  }
  const awake: { id?: number } = {}

  let refreshing: Promise<void> | undefined
  function refreshWorkspaces() {
    if (!state.value.signedIn || state.value.busy) return Promise.resolve()
    refreshing ??= call({ op: "refreshWorkspaces" })
      .then(() => undefined)
      .finally(() => {
        refreshing = undefined
      })
    return refreshing
  }

  const provider = ctx.provide(OpenBase, {
    state: () => state.value,
    signIn: () => call({ op: "signIn" }).then(() => undefined),
    addWorkspace: () => call({ op: "addWorkspace" }).then(() => undefined),
    refreshWorkspaces,
    signOut: () => call({ op: "signOut" }).then(() => undefined),
    start: (input) => call({ op: "start", tenant: input.tenant }).then(() => undefined),
    stop: (input) => call({ op: "stop", tenant: input.tenant }).then(() => undefined),
    newApp: (input) => call({ op: "newApp", tenant: input.tenant }).then((value) => Schema.decodeUnknownSync(Directory)(value)),
    newSite: (input) =>
      call({ op: "newSite", tenant: input.tenant, name: input.name, language: input.language, briefing: input.briefing }).then((value) =>
        Schema.decodeUnknownSync(BuildableSite)(value),
      ),
    installOpenWebsite: (input) =>
      call({ op: "installOpenWebsite", tenant: input.tenant }).then((value) => Schema.decodeUnknownSync(Schema.Struct({ slug: Schema.String }))(value)),
    openFolder: (input) => call({ op: "openFolder", tenant: input.tenant }).then(() => undefined),
    apps: (input) => call({ op: "apps", tenant: input.tenant }).then((value) => Schema.decodeUnknownSync(AppListing)(value)),
    canDictate: (input) => call({ op: "canDictate", tenant: input.tenant }).then(Schema.decodeUnknownSync(Schema.Boolean)),
    transcribe: (input) =>
      call({ op: "transcribe", tenant: input.tenant, audio: input.audio, durationMs: input.durationMs }).then(Schema.decodeUnknownSync(Dictation)),
    openApp: (input) =>
      call({ op: "openApp", tenant: input.tenant, slug: input.slug, site: input.site }).then((value) => Schema.decodeUnknownSync(Directory)(value)),
    manage: (input) =>
      call({ op: "manage", tenant: input.tenant, slug: input.slug, path: input.path }).then((value) =>
        Schema.decodeUnknownSync(Schema.String)(value),
      ),
    siteDetail: (input) =>
      call({ op: "siteDetail", tenant: input.tenant, slug: input.slug }).then((value) => Schema.decodeUnknownSync(SiteDetail)(value)),
    goLive: (input) =>
      call({
        op: "goLive",
        tenant: input.tenant,
        slug: input.slug,
        deploymentId: input.deploymentId,
        legalPagesConfirmed: input.legalPagesConfirmed,
        appContractsConfirmed: input.appContractsConfirmed,
      }).then((value) => Schema.decodeUnknownSync(GoLiveResult)(value)),
    rollback: (input) =>
      call({ op: "rollback", tenant: input.tenant, slug: input.slug }).then((value) =>
        Schema.decodeUnknownSync(Schema.Struct({ liveUrl: Schema.NullOr(Schema.String) }))(value),
      ),
    siteHead: (input) =>
      call({ op: "siteHead", tenant: input.tenant, slug: input.slug }).then((value) => Schema.decodeUnknownSync(Schema.NullOr(Schema.String))(value)),
    siteSubjects: (input) =>
      call({ op: "siteSubjects", tenant: input.tenant, slug: input.slug, commits: input.commits }).then((value) =>
        Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ commit: Schema.String, subject: Schema.String })))(value),
      ),
    newBundle: (input) => call({ op: "newBundle", tenant: input.tenant }).then(Schema.decodeUnknownSync(Directory)),
    openBundle: (input) =>
      call({ op: "openBundle", tenant: input.tenant, bundle: input.bundle, name: input.name }).then(Schema.decodeUnknownSync(Directory)),
    createBundle: (input) =>
      call({ op: "createBundle", tenant: input.tenant, name: input.name, parts: input.parts }).then(
        Schema.decodeUnknownSync(Schema.Struct({ bundle: BuildableBundle })),
      ),
    changeBundle: (input) =>
      call({ op: "changeBundle", tenant: input.tenant, bundle: input.bundle, name: input.name, add: input.add, remove: input.remove }).then(
        () => undefined,
      ),
    dissolveBundle: (input) => call({ op: "dissolveBundle", tenant: input.tenant, bundle: input.bundle }).then(() => undefined),
    tryBundle: (input) =>
      call({ op: "tryBundle", tenant: input.tenant, bundle: input.bundle }).then(Schema.decodeUnknownSync(BundleTrial)),
    manageBundle: (input) =>
      call({ op: "manageBundle", tenant: input.tenant, bundle: input.bundle }).then(Schema.decodeUnknownSync(Schema.String)),
    reveal: (input) => call({ op: "reveal", tenant: input.tenant, directory: input.directory }).then(() => undefined),
    rename: (input) => call({ op: "rename", tenant: input.tenant, slug: input.slug, name: input.name }).then(() => undefined),
    remove: (input) =>
      call({ op: "remove", tenant: input.tenant, directory: input.directory, slug: input.slug }).then((value) =>
        Schema.decodeUnknownSync(Removal)(value),
      ),
    icon: (input) => call({ op: "icon", tenant: input.tenant, sha: input.sha }).then((value) => Schema.decodeUnknownSync(Schema.String)(value)),
  })

  function publish(next: BridgeState) {
    state.value = next
    keepAwake(next.workspaces.some((workspace) => workspace.building))
    provider.changed()
  }

  // A turn's claim lapses while the computer sleeps, and the platform then stops it. The display may still turn off
  // and lock; only sleep is held off, and only while a turn runs.
  function keepAwake(building: boolean) {
    if (building && awake.id === undefined) awake.id = powerSaveBlocker.start("prevent-app-suspension")
    if (!building && awake.id !== undefined) {
      if (powerSaveBlocker.isStarted(awake.id)) powerSaveBlocker.stop(awake.id)
      awake.id = undefined
    }
  }

  function call(command: Command) {
    const child = run.child
    if (!child) return Promise.reject(new Error(ctx.t("error.unavailable")))
    const id = run.next++
    return new Promise<unknown>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      child.stdin.write(`${JSON.stringify({ id, ...command })}\n`)
    })
  }

  function receive(text: string) {
    const line = Schema.decodeUnknownOption(Line)(text)
    if (Option.isNone(line)) {
      ctx.log.write("error", "[openbase] unknown bridge line", {})
      return
    }
    const message = line.value
    if (message.type === "state") {
      const { type: _, ...rest } = message
      const starting = !state.value.running
      publish({ ...rest, running: true })
      // Show the saved list immediately. A browser sign-in already fetches a fresh list.
      if (starting) void refreshWorkspaces().catch(() => undefined)
      run.delay = 1000
      return
    }
    const waiting = pending.get(message.id)
    pending.delete(message.id)
    if (!waiting) return
    if (message.ok) waiting.resolve(message.value)
    else waiting.reject(new Error(message.error ?? ctx.t("error.unavailable")))
  }

  function start() {
    if (run.stopped) return
    const child = spawn(bridge, [], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, OPENBUILD_RESOURCES: dir, OPENBUILD_OPENCODE: opencode },
      windowsHide: true,
    })
    run.child = child
    createInterface({ input: child.stdout }).on("line", receive)
    // The bridge logs no personal data (AGENTS.md, Security), so its lines go to the desktop's log as they are.
    createInterface({ input: child.stderr }).on("line", (text) => ctx.log.write("info", "[openbase] bridge", { text }))
    child.on("error", (error) => ctx.log.write("error", "[openbase] bridge did not start", { message: error.message }))
    child.on("exit", (code) => {
      if (run.child === child) run.child = undefined
      pending.forEach((waiting) => waiting.reject(new Error(ctx.t("error.unavailable"))))
      pending.clear()
      publish({ ...state.value, running: false, workspaces: [] })
      if (run.stopped) return
      ctx.log.write("error", "[openbase] bridge ended", { code })
      setTimeout(start, run.delay)
      run.delay = Math.min(run.delay * 2, 30_000)
    })
  }

  ctx.onCleanup(() => {
    run.stopped = true
    keepAwake(false)
    // Closing its input ends the bridge, which stops the workspaces' servers and ends their turns first.
    run.child?.stdin.end()
    const child = run.child
    if (child) setTimeout(() => child.kill(), 5000).unref()
  })
  start()
}

export default setup
