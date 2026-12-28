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

/** What the person tries and publishes: a bundle, or one app or website on its own (ADR 0129). */
export const Whole = Schema.Union([Schema.Struct({ bundle: Schema.NonEmptyString }), Schema.Struct({ part: Schema.NonEmptyString })])

export type Whole = typeof Whole.Type

const TenantWhole = Schema.Struct({ tenant: Schema.NonEmptyString, whole: Whole })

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
  /** Its page on OpenBase.one: people, domains, history. */
  managePath: Schema.String,
})

export type BuildableApp = typeof BuildableApp.Type

/** A website the person may change. */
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

/** The parts of a whole in one test environment with example data (ADR 0127). */
export const Trial = Schema.Struct({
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

export type Trial = typeof Trial.Type

/** How an app works, in the person's words; publishing confirms it. */
export const PartDesign = Schema.Struct({
  version: Schema.Number,
  hash: Schema.String,
  status: Schema.Literals(["open", "ready", "confirmed"]),
  summary: Schema.String,
  rules: Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String })),
  scenarios: Schema.Array(
    Schema.Struct({ id: Schema.String, refused: Schema.Boolean, given: Schema.String, when: Schema.String, then: Schema.String }),
  ),
  decisions: Schema.Array(Schema.String),
  sharing: Schema.Struct({ gives: Schema.Array(Schema.String), uses: Schema.Array(Schema.String) }),
})

export type PartDesign = typeof PartDesign.Type

export const ReviewPart = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(["app", "site"]),
  state: Schema.Literals(["new", "current", "unbuilt"]),
  deploymentId: Schema.NullOr(Schema.String),
  /** Everything passed except the person's yes. */
  awaitingConfirmation: Schema.optional(Schema.Boolean),
  ok: Schema.Boolean,
  /** The platform's checks in the builder's words, and their kinds, which the window has words for. */
  reasons: Schema.Array(Schema.String),
  kinds: Schema.Array(Schema.String),
  design: Schema.NullOr(PartDesign),
  site: Schema.NullOr(Schema.Struct({ url: Schema.NullOr(Schema.String), missing: Schema.Array(Schema.Literals(["domain", "imprint", "privacy"])) })),
})

export type ReviewPart = typeof ReviewPart.Type

export const Release = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  at: Schema.String,
  by: Schema.String,
  undoneById: Schema.NullOr(Schema.String),
  parts: Schema.Array(
    Schema.Struct({
      slug: Schema.String,
      name: Schema.String,
      from: Schema.NullOr(Schema.String),
      first: Schema.Boolean,
      current: Schema.Boolean,
      needsAdmin: Schema.Boolean,
    }),
  ),
})

export type Release = typeof Release.Type

/** What would go live, what is missing, and what went live before (apps/workspace-portal/src/lib/openbuild/together.server.ts). */
export const Review = Schema.Struct({
  ready: Schema.Boolean,
  busy: Schema.Boolean,
  parts: Schema.Array(ReviewPart),
  /** What the apps want to do in each other on their own. An admin allows it with the publish. */
  calls: Schema.Array(Schema.Struct({ key: Schema.String, caller: Schema.String, what: Schema.String, holder: Schema.String })),
  releases: Schema.Array(Release),
  viewer: Schema.Struct({ isAdmin: Schema.Boolean, mayPublish: Schema.Boolean }),
})

export type Review = typeof Review.Type

/** Exactly what the person read. */
export const ReadParts = Schema.Struct({
  parts: Schema.Array(
    Schema.Struct({
      slug: Schema.String,
      deploymentId: Schema.String,
      design: Schema.optional(Schema.Struct({ version: Schema.Number, hash: Schema.String })),
    }),
  ),
  calls: Schema.Array(Schema.String),
})

export type ReadParts = typeof ReadParts.Type

/** `published` is false when the admins were asked instead. */
export const PublishResult = Schema.Struct({ published: Schema.Boolean })

export type PublishResult = typeof PublishResult.Type

/** A new app's folder before its first message made the app. */
export const DraftApp = Schema.Struct({ directory: Schema.String, name: Schema.String })

export type DraftApp = typeof DraftApp.Type

export const AppListing = Schema.Struct({
  build: Schema.Struct({ canStart: Schema.Boolean, reason: Schema.NullOr(Schema.String) }),
  apps: Schema.Array(BuildableApp),
  sites: Schema.Array(BuildableSite),
  drafts: Schema.Array(DraftApp),
  bundles: Schema.Array(BuildableBundle),
  /** Live apps that share what they keep, installed ones included. A bundle can use them without changing them. */
  usable: Schema.Array(Schema.Struct({ slug: Schema.String, name: Schema.String })),
})

/** One change to a bundle at a time. */
export type BundleChange = { name?: string; add?: string; use?: string; remove?: string }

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
        /** A website, whose folder and first message are a website's, not an app's. */
        site: Schema.optional(Schema.Boolean),
      }),
      output: Directory,
    },
    icon: { input: Schema.Struct({ tenant: Schema.NonEmptyString, sha: Schema.String }), output: Schema.String },
    manage: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        slug: Schema.NonEmptyString,
        /** Opens this path on OpenBase.one instead of the app's own page. */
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
        /** Adds a part the agent may change, or lets it change one that is only used so far. */
        add: Schema.optional(Schema.String),
        /** A part it only uses, also when the agent changed it before. */
        use: Schema.optional(Schema.String),
        remove: Schema.optional(Schema.String),
      }),
    },
    /** Only the common name goes; the apps and websites stay. */
    dissolveBundle: { input: TenantBundle },
    /** Opens every part with a build in a new test environment. */
    tryOut: { input: TenantWhole, output: Trial },
    review: { input: TenantWhole, output: Review },
    publish: { input: Schema.Struct({ tenant: Schema.NonEmptyString, whole: Whole, read: ReadParts }), output: PublishResult },
    takeBack: { input: Schema.Struct({ tenant: Schema.NonEmptyString, whole: Whole, release: Schema.NonEmptyString }) },
    /** A one-time address of the bundle's page on OpenBase.one. */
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
