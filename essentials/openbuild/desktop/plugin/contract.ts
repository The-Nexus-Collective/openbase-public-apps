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
  /** The chat whose agent waits for the person's yes or no, and the question. */
  asking: Schema.optional(Schema.Struct({ chat: Schema.String, question: Schema.String })),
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
const TenantSlug = Schema.Struct({ tenant: Schema.NonEmptyString, slug: Schema.NonEmptyString })

/** What the person tries and publishes: what a chat works on (a bundle), one app or website, or several at once (ADR 0129, ADR 0133). */
export const Whole = Schema.Union([
  Schema.Struct({ bundle: Schema.NonEmptyString }),
  Schema.Struct({ part: Schema.NonEmptyString }),
  Schema.Struct({ parts: Schema.Array(Schema.NonEmptyString) }),
])

export type Whole = typeof Whole.Type

const TenantWhole = Schema.Struct({ tenant: Schema.NonEmptyString, whole: Whole })

export const Dictation = Schema.Union([
  Schema.Struct({ text: Schema.NonEmptyString }),
  Schema.Struct({ error: Schema.Literals(["unavailable", "silent", "failed", "retryable"]) }),
])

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
  /** It calls actions of apps, such as placing an order. Older portals do not say. */
  callsApps: Schema.optional(Schema.Boolean),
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

/** Apps and websites that were built together in one folder before chats belonged to the workspace (ADR 0125). */
export const BuildableBundle = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parts: Schema.Array(BundlePart),
  directory: Schema.optional(Schema.String),
})

export type BuildableBundle = typeof BuildableBundle.Type

/**
 * All that one message of a chat changed, or one push without a chat (packages/apps-core/src/overview.ts). `chat`: the
 * key of the person's own chat it came from, which is OpenCode's id of it; of anyone else's only the name is told.
 */
export const Change = Schema.Struct({
  at: Schema.String,
  by: Schema.String,
  mine: Schema.Boolean,
  chat: Schema.NullOr(Schema.String),
  what: Schema.Array(Schema.String),
})

export type Change = typeof Change.Type

/** What of the workspace's apps and websites is not live yet, and what each of the person's chats changed (ADR 0133). */
export const Overview = Schema.Struct({
  viewer: Schema.Struct({ isAdmin: Schema.Boolean }),
  parts: Schema.Array(
    Schema.Struct({
      slug: Schema.String,
      name: Schema.String,
      kind: Schema.Literals(["app", "site"]),
      live: Schema.Boolean,
      /** An admin took the website offline. */
      offline: Schema.Boolean,
      state: Schema.Literals(["new", "current", "unbuilt"]),
      busy: Schema.Boolean,
      /** A pushed version is still being built. */
      building: Schema.Boolean,
      /** Newest first; empty while the newest version is live. */
      changes: Schema.Array(Change),
      usedBy: Schema.Array(Schema.String),
      /** What it takes from others, also before it is live. Older portals do not say. */
      uses: Schema.optional(Schema.Array(Schema.Struct({ slug: Schema.String, name: Schema.String }))),
      /** The version people use now, and since when. Older portals do not say. */
      version: Schema.optional(Schema.NullOr(Schema.Struct({ number: Schema.Number, since: Schema.String }))),
      /** The agent stopped halfway and said so; it does not go live like this. */
      unfinished: Schema.NullOr(Schema.Struct({ note: Schema.String, by: Schema.String, mine: Schema.Boolean, chat: Schema.NullOr(Schema.String) })),
    }),
  ),
  chats: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      /** The bundle behind the chat, to try and publish what it works on. */
      id: Schema.String,
      parts: Schema.Array(
        Schema.Struct({ slug: Schema.String, name: Schema.String, kind: Schema.Literals(["app", "site"]), changed: Schema.Boolean }),
      ),
    }),
  ),
})

export type Overview = typeof Overview.Type

/** The parts of a whole in one test environment with example data (ADR 0127). */
export const Trial = Schema.Struct({
  sandbox: Schema.Struct({ id: Schema.String, expiresAt: Schema.String }),
  parts: Schema.Array(
    Schema.Struct({
      slug: Schema.String,
      /** Opened beside the others because they need it; an older portal opens none and names none. */
      name: Schema.optional(Schema.String),
      used: Schema.optional(Schema.Boolean),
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

/** What anyone on the internet reads with a new version and could not before (packages/apps-core/src/visitor-openings.ts). */
export const VisitorOpening = Schema.Struct({
  label: Schema.String,
  /** Only entries where one of these is switched on; empty: every entry. */
  onlyIf: Schema.Array(Schema.String),
  fields: Schema.Array(Schema.Struct({ label: Schema.String, file: Schema.Boolean })),
})

export type VisitorOpening = typeof VisitorOpening.Type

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
  /** What of it is not live yet, and whose work that is. */
  pending: Schema.optional(Schema.Array(Change)),
  /** Why it comes along although nobody chose it: these need its new version. */
  neededBy: Schema.optional(Schema.Array(Schema.String)),
  /** An older portal does not say. */
  opens: Schema.optional(Schema.Array(VisitorOpening)),
  site: Schema.NullOr(Schema.Struct({ url: Schema.NullOr(Schema.String), missing: Schema.Array(Schema.Literals(["domain", "imprint", "privacy"])) })),
})

export type ReviewPart = typeof ReviewPart.Type

export const Release = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  at: Schema.String,
  by: Schema.String,
  undoneById: Schema.NullOr(Schema.String),
  /** What would stop working, when this were taken back. */
  losers: Schema.optional(Schema.Array(Schema.String)),
  /** False when something went live with it that the person may not change; an older portal does not say. */
  mayTakeBack: Schema.optional(Schema.Boolean),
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

export const AppListing = Schema.Struct({
  build: Schema.Struct({ canStart: Schema.Boolean, reason: Schema.NullOr(Schema.String) }),
  apps: Schema.Array(BuildableApp),
  sites: Schema.Array(BuildableSite),
  bundles: Schema.Array(BuildableBundle),
  /** Older portals have none. */
  overview: Schema.optional(Overview),
})

/** What the agent wants to change that existed before its chat (packages/apps-core/src/change-asks.ts). The names and who uses each come from the platform, the reason from the agent. */
export const Question = Schema.Struct({
  id: Schema.String,
  state: Schema.Literals(["open", "allowed", "declined", "withdrawn"]),
  reason: Schema.String,
  parts: Schema.Array(
    Schema.Struct({
      slug: Schema.String,
      name: Schema.String,
      kind: Schema.Literals(["app", "site"]),
      live: Schema.Boolean,
      usedBy: Schema.Array(Schema.String),
    }),
  ),
})

export type Question = typeof Question.Type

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

export const WebsiteDomain = Schema.Struct({
  domain: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["proof", "certificate", "reach", "serving"]),
  /** What to enter where the domain is managed. */
  records: Schema.Array(Schema.Struct({ type: Schema.String, name: Schema.String, value: Schema.String })),
  checkedAt: Schema.NullOr(Schema.String),
})

export type WebsiteDomain = typeof WebsiteDomain.Type

/** A website as its page on OpenBase.one shows it (apps/workspace-portal/src/lib/websites/types.ts), as far as OpenBuild does. */
export const Website = Schema.Struct({
  slug: Schema.String,
  /** The address it always has. */
  address: Schema.String,
  domains: Schema.Array(WebsiteDomain),
  mayManageDomains: Schema.Boolean,
})

export type Website = typeof Website.Type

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
    siteDetail: { input: TenantSlug, output: SiteDetail },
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
      input: TenantSlug,
      output: Schema.Struct({ liveUrl: Schema.NullOr(Schema.String) }),
    },
    /** The website checkout's current commit, when the folder is already on this computer. */
    siteHead: {
      input: TenantSlug,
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
    /** Opens every part with a build in a new test environment. */
    tryOut: { input: TenantWhole, output: Trial },
    review: { input: TenantWhole, output: Review },
    publish: { input: Schema.Struct({ tenant: Schema.NonEmptyString, whole: Whole, read: ReadParts }), output: PublishResult },
    takeBack: { input: Schema.Struct({ tenant: Schema.NonEmptyString, whole: Whole, release: Schema.NonEmptyString }) },
    question: { input: Schema.Struct({ tenant: Schema.NonEmptyString, question: Schema.NonEmptyString }), output: Question },
    /** The person's click on it, with their own sign-in. */
    answer: { input: Schema.Struct({ tenant: Schema.NonEmptyString, question: Schema.NonEmptyString, allow: Schema.Boolean }) },
    reveal: { input: Schema.Struct({ tenant: Schema.NonEmptyString, directory: Schema.String }) },
    rename: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        slug: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        site: Schema.Boolean,
      }),
    },
    remove: {
      input: Schema.Struct({ tenant: Schema.NonEmptyString, slug: Schema.NonEmptyString, directory: Schema.optional(Schema.String) }),
      output: Removal,
    },
    website: { input: TenantSlug, output: Website },
    setOffline: { input: Schema.Struct({ tenant: Schema.NonEmptyString, slug: Schema.NonEmptyString, offline: Schema.Boolean }) },
    /** Answers with the website after it. */
    domain: {
      input: Schema.Struct({
        tenant: Schema.NonEmptyString,
        slug: Schema.NonEmptyString,
        action: Schema.Literals(["add", "check", "remove"]),
        domain: Schema.NonEmptyString,
      }),
      output: Website,
    },
  },
})
