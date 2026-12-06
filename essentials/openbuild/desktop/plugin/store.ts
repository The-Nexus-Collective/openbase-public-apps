import { createSignal, type Accessor } from "solid-js"
import type { AppListing, BridgeState } from "./contract"
import type en from "./i18n/en"

export type { AppListing, BridgeState, BridgeWorkspace, BuildableApp, DraftApp } from "./contract"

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
  signOut(): Promise<void>
  /** Resolves once the workspace's server is ready, false when it could not start. */
  connect(tenant: string): Promise<boolean>
  newApp(tenant: string): Promise<{ directory: string }>
  openApp(tenant: string, slug: string): Promise<{ directory: string }>
  apps(tenant: string): Promise<AppListing>
  icon(tenant: string, sha: string): Promise<string>
  /** A one-time address that opens the app's page on OpenBase.one in the system browser, signed in. */
  manage(tenant: string, slug: string): Promise<string>
  /** Opens one app's folder in the file manager, when it sits in the workspace folder. */
  reveal(tenant: string, directory: string): Promise<void>
  /**
   * Deletes a draft's folder, or asks the platform to delete an app and then removes its folder.
   * A refusal keeps both and names why.
   */
  remove(tenant: string, input: { directory?: string; slug?: string }): Promise<{ removed: boolean; reason?: string }>
  openFolder(tenant: string): Promise<void>
  /** Shows an error the person can act on. */
  fail(cause: unknown): void
}

const [bridge, setBridge] = createSignal<OpenBuildBridge>()

export const openBuildBridge = bridge

export function provideOpenBuildBridge(value: OpenBuildBridge) {
  setBridge(() => value)
}
