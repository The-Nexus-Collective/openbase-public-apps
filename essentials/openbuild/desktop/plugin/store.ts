import { createSignal, type Accessor } from "solid-js"
import type { AppListing, BridgeState } from "./contract"
import type en from "./i18n/en"

export type {
  AppListing,
  BridgeState,
  BridgeWorkspace,
  BuildableApp,
  BuildableBundle,
  BuildableSite,
  BundlePart,
  Change,
  GoLiveResult,
  Overview,
  PartDesign,
  PublishResult,
  Question,
  ReadParts,
  Release,
  Review,
  ReviewPart,
  VisitorOpening,
  SiteBuild,
  SiteDetail,
  Trial,
  Website,
  WebsiteDomain,
  Whole,
} from "./contract"

export type OpenBuildTextKey = keyof typeof en

/** The bridge as OpenBuild's window uses it (packages/app/src/openbuild), set up by the `openbase` plugin. */
export type OpenBuildBridge = {
  readonly state: Accessor<BridgeState | undefined>
  /** The plugin's strings in the app's language. */
  readonly t: (key: OpenBuildTextKey, params?: Record<string, string | number>) => string
  /** The workspace's server key in the app (`openbase:<tenant>`). */
  readonly serverKey: (tenant: string) => string
  signIn(): Promise<void>
  addWorkspace(): Promise<void>
  refreshWorkspaces(): Promise<void>
  signOut(): Promise<void>
  /** Resolves once the workspace's server is ready, false when it could not start. */
  connect(tenant: string): Promise<boolean>
  apps(tenant: string): Promise<AppListing>
  canDictate(tenant: string): Promise<boolean>
  transcribe(tenant: string, audio: string, durationMs: number): Promise<typeof import("./contract").Dictation.Type>
  icon(tenant: string, sha: string): Promise<string>
  /** A one-time address that opens the app or website on OpenBase.one in the system browser, signed in. */
  manage(tenant: string, slug: string, path?: string): Promise<string>
  /** One website's go-live checklist. */
  siteDetail(tenant: string, slug: string): Promise<import("./contract").SiteDetail>
  /** Makes one chosen version of a website live. */
  goLive(
    tenant: string,
    slug: string,
    input?: { deploymentId?: string; legalPagesConfirmed?: boolean },
  ): Promise<import("./contract").GoLiveResult>
  /** Puts the version that was live before the current one back on the visitor address. */
  rollback(tenant: string, slug: string): Promise<{ liveUrl: string | null }>
  /** The local website checkout's HEAD, or null when the folder has none yet. */
  siteHead(tenant: string, slug: string): Promise<string | null>
  /** Subjects of commits the local website folder already has. Commits it does not have are omitted. */
  siteSubjects(tenant: string, slug: string, commits: readonly string[]): Promise<{ commit: string; subject: string }[]>
  /** Opens every part with a build in a new test environment with example data. */
  tryOut(tenant: string, whole: import("./contract").Whole): Promise<import("./contract").Trial>
  /** What would go live, what is missing, and what went live before. */
  review(tenant: string, whole: import("./contract").Whole): Promise<import("./contract").Review>
  /** Takes exactly what the person read live, or asks the admins to. */
  publish(tenant: string, whole: import("./contract").Whole, read: import("./contract").ReadParts): Promise<import("./contract").PublishResult>
  takeBack(tenant: string, whole: import("./contract").Whole, release: string): Promise<void>
  /** What the agent asks before it changes existing apps and websites. */
  question(tenant: string, question: string): Promise<import("./contract").Question>
  answer(tenant: string, question: string, allow: boolean): Promise<void>
  rename(tenant: string, slug: string, name: string, site: boolean): Promise<void>
  website(tenant: string, slug: string): Promise<import("./contract").Website>
  /** Takes a website offline or brings it back as it was. Admins only. */
  setOffline(tenant: string, slug: string, offline: boolean): Promise<void>
  /** Adds a domain, looks at it now, or takes it off, and answers with the website after it. */
  domain(tenant: string, slug: string, action: "add" | "check" | "remove", domain: string): Promise<import("./contract").Website>
  /** Opens one app's folder in the file manager, when it sits in the workspace folder. */
  reveal(tenant: string, directory: string): Promise<void>
  /** Asks the platform to delete an app and then removes its folder. A refusal keeps both and names why. */
  remove(tenant: string, slug: string, directory?: string): Promise<{ removed: boolean; reason?: string }>
  openFolder(tenant: string): Promise<void>
  /** Shows an error the person can act on. */
  fail(cause: unknown): void
}

const [bridge, setBridge] = createSignal<OpenBuildBridge>()

// The window can reload to apply the account language during browser sign-in.
export const WORKSPACE_PICKER_KEY = "openbuild.chooseWorkspace"

export const openBuildBridge = bridge

export function provideOpenBuildBridge(value: OpenBuildBridge) {
  setBridge(() => value)
}
