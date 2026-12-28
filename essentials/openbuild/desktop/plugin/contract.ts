import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

export const WorkspacePhase = Schema.Literals(["stopped", "starting", "ready", "failed"])

/** A workspace of the person, as the bridge reports it (desktop/host/src/protocol.rs). */
export const BridgeWorkspace = Schema.Struct({
  tenant: Schema.String,
  name: Schema.String,
  /** `#rrggbb`, the same in every OpenBase.one program. */
  color: Schema.String,
  initials: Schema.String,
  phase: WorkspacePhase,
  /** Grows when a turn ended, which may have made or changed an app. */
  revision: Schema.Number,
  /** A turn runs on this computer; main keeps the computer from sleeping meanwhile. */
  building: Schema.Boolean,
  error: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  password: Schema.optional(Schema.String),
  folder: Schema.optional(Schema.String),
})

export type BridgeWorkspace = typeof BridgeWorkspace.Type

export const BridgePerson = Schema.Struct({ name: Schema.String, initials: Schema.String, color: Schema.String })

export const BridgeState = Schema.Struct({
  /** The bridge process runs; false while it starts again after it ended. */
  running: Schema.Boolean,
  signedIn: Schema.Boolean,
  person: Schema.optional(BridgePerson),
  /** A sign-in runs in the system browser. */
  busy: Schema.Boolean,
  /** OpenCode's name of the person's language in OpenBase.one. */
  language: Schema.String,
  workspaces: Schema.Array(BridgeWorkspace),
})

export type BridgeState = typeof BridgeState.Type

const Tenant = Schema.Struct({ tenant: Schema.NonEmptyString })
/** `bundle` and not `id`: the bridge numbers its requests with `id`. */
const TenantBundle = Schema.Struct({ tenant: Schema.NonEmptyString, bundle: Schema.NonEmptyString })

export const Dictation = Schema.Union([
  Schema.Struct({ text: Schema.NonEmptyString }),
  Schema.Struct({ error: Schema.Literals(["unavailable", "silent", "failed", "retryable"]) }),
])

export const Directory = Schema.Struct({ directory: Schema.String })

export const AppColor = Schema.Literals(["blue", "green", "orange", "red", "purple", "teal", "amber", "pink", "slate"])

/** An app the person may build in the workspace (apps/workspace-portal/src/lib/openbuild/apps.server.ts), with its folder here once it has one. */
export const BuildableApp = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  color: AppColor,
  iconImage: Schema.NullOr(Schema.String),
  published: Schema.Boolean,
  hasPreview: Schema.Boolean,
  canRename: Schema.Boolean,
  directory: Schema.optional(Schema.String),
  /** Where the person previews and publishes it on OpenBase.one. */
  managePath: Schema.String,
})

export type BuildableApp = typeof BuildableApp.Type

/** A website from OpenWebsite the person may change (same API as apps, with its own go-live path). */
export const BuildableSite = Schema.Struct({
  slug: Schema.String,
  siteId: Schema.String,
  name: Schema.String,
  canChange: Schema.Boolean,
  published: Schema.Boolean,
  hasPreview: Schema.Boolean,
  previewUrl: Schema.NullOr(Schema.String),
  liveUrl: Schema.NullOr(Schema.String),
  managePath: Schema.String,
  directory: Schema.optional(Schema.String),
})

export type BuildableSite = typeof BuildableSite.Type

/** An app or a website that belongs to a bundle (desktop/host/src/bundles.rs). */
export const BundlePart = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(["app", "site"]),
  live: Schema.Boolean,
  /** Whether the person and the agent may change it in this bundle. */
  change: Schema.Boolean,
  /** The person may, and has not allowed the agent yet. */
  allow: Schema.Boolean,
})

export type BundlePart = typeof BundlePart.Type

/** Apps and websites under one name, with one folder, one chat and one publish (ADR 0125). */
export const BuildableBundle = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parts: Schema.Array(BundlePart),
  directory: Schema.optional(Schema.String),
})

export type BuildableBundle = typeof BuildableBundle.Type

/** The parts of a bundle in one test environment with example data (ADR 0127). */
export const BundleTrial = Schema.Struct({
  sandbox: Schema.Struct({ id: Schema.String, expiresAt: Schema.String }),
  parts: Schema.Array(
    Schema.Struct({
      slug: Schema.String,
      kind: Schema.Literals(["app", "site"]),
      commit: Schema.String,
      /** An address per test person that opens the part without a sign-in. */
      links: Schema.Record(Schema.String, Schema.String),
    }),
  ),
  /** Parts without a build to open. */
  leftOut: Schema.Array(Schema.String),
})

export type BundleTrial = typeof BundleTrial.Type

/** A new app's folder before its first message made the app. */
export const DraftApp = Schema.Struct({ directory: Schema.String, name: Schema.String })

export type DraftApp = typeof DraftApp.Type

export const AppListing = Schema.Struct({
  build: Schema.Struct({ canStart: Schema.Boolean, reason: Schema.NullOr(Schema.String) }),
  apps: Schema.Array(BuildableApp),
  sites: Schema.Array(BuildableSite),
  drafts: Schema.Array(DraftApp),
  /** Whether OpenWebsite is installed so OpenBuild can offer “New website”. Older portals omit it. */
  sitesAvailable: Schema.optional(Schema.Boolean),
  /** Whether this person may install OpenWebsite. Older portals omit it. */
  canInstallApps: Schema.optional(Schema.Boolean),
  /** Whether one entry builds apps and websites alike, in bundles. */
  bundlesAvailable: Schema.optional(Schema.Boolean),
  bundles: Schema.optional(Schema.Array(BuildableBundle)),
})

export type AppListing = typeof AppListing.Type

export const SiteBuild = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  commit: Schema.String,
  createdAt: Schema.String,
  error: Schema.NullOr(Schema.String),
  isPreview: Schema.Boolean,
  isLive: Schema.Boolean,
})

export type SiteBuild = typeof SiteBuild.Type

export const SiteDetail = Schema.Struct({
  slug: Schema.String,
  siteId: Schema.String,
  name: Schema.String,
  canChange: Schema.Boolean,
  published: Schema.Boolean,
  hasPreview: Schema.Boolean,
  previewUrl: Schema.NullOr(Schema.String),
  liveUrl: Schema.NullOr(Schema.String),
  managePath: Schema.String,
  checklist: Schema.Array(Schema.Struct({ item: Schema.String, done: Schema.Boolean })),
  /** Newest builds, when the portal sends them. Older portals omit the list. */
  builds: Schema.optional(Schema.Array(SiteBuild)),
})

export type SiteDetail = typeof SiteDetail.Type

export const GoLiveResult = Schema.Struct({
  release: Schema.Struct({ id: Schema.String }),
  liveUrl: Schema.NullOr(Schema.String),
  withoutOwnDomain: Schema.Boolean,
})

export type GoLiveResult = typeof GoLiveResult.Type

/** What a delete did: the app is gone, or it stayed and `reason` says why (`admin`, `retained`, `revision`, `retained,revision`, `blocked`). */
export const Removal = Schema.Struct({
  removed: Schema.Boolean,
  reason: Schema.optional(Schema.String),
})

export type Removal = typeof Removal.Type

/** The person's OpenBase.one sign-in and workspaces, which main's bridge holds. */
export const OpenBase = Ipc.define({
  id: "openbase",
  state: BridgeState,
  methods: {
    signIn: {},
    addWorkspace: {},
    refreshWorkspaces: {},
    signOut: {},
    start: { input: Tenant },
    stop: { input: Tenant },
    newApp: { input: Tenant, output: Directory },
    /** Creates a website through OpenWebsite; returns the listing row (no local folder yet). */
    newSite: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        language: Schema.NonEmptyString,
        briefing: Schema.optional(Schema.String),
      }),
      output: BuildableSite,
    },
    /** Installs OpenWebsite. Only an admin of the workspace. */
    installOpenWebsite: { input: Tenant, output: Schema.Struct({ slug: Schema.String }) },
    openFolder: { input: Tenant },
    apps: { input: Tenant, output: AppListing },
    canDictate: { input: Tenant, output: Schema.Boolean },
    transcribe: {
      input: Schema.Struct({ tenant: Schema.NonEmptyString, audio: Schema.NonEmptyString, durationMs: Schema.Number }),
      output: Dictation,
    },
    openApp: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        slug: Schema.NonEmptyString,
        /** A website of OpenWebsite, whose folder and first message are a website's, not an app's. */
        site: Schema.optional(Schema.Boolean),
      }),
      output: Directory,
    },
    icon: { input: Schema.Struct({ tenant: Schema.NonEmptyString, sha: Schema.String }), output: Schema.String },
    manage: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        slug: Schema.NonEmptyString,
        /** Opens this path on OpenBase.one instead of the app's build page (websites use OpenWebsite). */
        path: Schema.optional(Schema.String),
      }),
      output: Schema.String,
    },
    siteDetail: { input: Schema.Struct({ tenant: Schema.NonEmptyString, slug: Schema.NonEmptyString }), output: SiteDetail },
    goLive: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        slug: Schema.NonEmptyString,
        deploymentId: Schema.optional(Schema.String),
        legalPagesConfirmed: Schema.optional(Schema.Boolean),
        appContractsConfirmed: Schema.optional(Schema.Boolean),
      }),
      output: GoLiveResult,
    },
    rollback: {
      input: Schema.Struct({ tenant: Schema.NonEmptyString, slug: Schema.NonEmptyString }),
      output: Schema.Struct({ liveUrl: Schema.NullOr(Schema.String) }),
    },
    /** The website checkout's current commit, when the folder is already on this computer. */
    siteHead: {
      input: Schema.Struct({ tenant: Schema.NonEmptyString, slug: Schema.NonEmptyString }),
      output: Schema.NullOr(Schema.String),
    },
    /** Commit subjects from the local website folder, for the builds list. Missing commits are omitted. */
    siteSubjects: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        slug: Schema.NonEmptyString,
        commits: Schema.Array(Schema.String),
      }),
      output: Schema.Array(Schema.Struct({ commit: Schema.String, subject: Schema.String })),
    },
    /** An empty folder for something new; its first message makes the bundle. */
    newBundle: { input: Tenant, output: Directory },
    openBundle: {
      input: Schema.Struct({ tenant: Schema.NonEmptyString, bundle: Schema.NonEmptyString, name: Schema.String }),
      output: Directory,
    },
    createBundle: {
      input: Schema.Struct({ tenant: Schema.NonEmptyString, name: Schema.NonEmptyString, parts: Schema.Array(Schema.String) }),
      output: Schema.Struct({ bundle: BuildableBundle }),
    },
    changeBundle: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        bundle: Schema.NonEmptyString,
        name: Schema.optional(Schema.String),
        /** Adds a part, or lets the agent change one that is in it. */
        add: Schema.optional(Schema.String),
        remove: Schema.optional(Schema.String),
      }),
    },
    /** Only the common name goes; the apps and websites stay. */
    dissolveBundle: { input: TenantBundle },
    /** Opens every part with a build in a new test environment. */
    tryBundle: { input: TenantBundle, output: BundleTrial },
    /** A one-time address of the page that publishes the bundle. */
    manageBundle: { input: TenantBundle, output: Schema.String },
    reveal: { input: Schema.Struct({ tenant: Schema.NonEmptyString, directory: Schema.String }) },
    rename: { input: Schema.Struct({ tenant: Schema.NonEmptyString, slug: Schema.NonEmptyString, name: Schema.NonEmptyString }) },
    remove: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        directory: Schema.optional(Schema.String),
        slug: Schema.optional(Schema.String),
      }),
      output: Removal,
    },
  },
})
