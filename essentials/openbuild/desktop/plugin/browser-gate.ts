/**
 * OpenBuild drives the agent browser for website previews (URL bar + viewport).
 * The custom Electron site-preview pane is not used.
 */

export type OpenBuildSiteBrowserRequest = {
  /** When true, the agent browser should show `url` for the current session. */
  show: boolean
  /** Full visitor preview / live URL including path. */
  url: string | null
  /** The address is a new one-time link: a tab left from an earlier link of the same site opens it, too. */
  fresh?: boolean
}

/** Chromium's title for the preview host's 401 page, which has no document title of its own. */
export const PREVIEW_LOCK_TITLE = "This preview opens through a preview link from the app that holds it."

let request: OpenBuildSiteBrowserRequest = { show: false, url: null }
const listeners = new Set<() => void>()

let blocked = false
const blockedListeners = new Set<() => void>()
/** Bumped after each finished preview load is checked, so a lock that stays put is seen again. */
let previewCheck = 0
const previewCheckListeners = new Set<() => void>()

export function openBuildSiteBrowserRequest(): OpenBuildSiteBrowserRequest {
  return request
}

export function setOpenBuildSiteBrowser(next: OpenBuildSiteBrowserRequest) {
  const same = request.show === next.show && request.url === next.url && request.fresh === next.fresh
  request = next
  if (!same) listeners.forEach((listener) => listener())
}

/** Subscribe to request changes (for Solid effects inside the browser model). */
export function onOpenBuildSiteBrowser(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function openBuildPreviewBlocked(): boolean {
  return blocked
}

export function setOpenBuildPreviewBlocked(next: boolean) {
  if (blocked === next) return
  blocked = next
  blockedListeners.forEach((listener) => listener())
}

export function onOpenBuildPreviewBlocked(listener: () => void): () => void {
  blockedListeners.add(listener)
  return () => blockedListeners.delete(listener)
}

export function openBuildPreviewCheck(): number {
  return previewCheck
}

export function noteOpenBuildPreviewCheck() {
  previewCheck += 1
  previewCheckListeners.forEach((listener) => listener())
}

export function onOpenBuildPreviewCheck(listener: () => void): () => void {
  previewCheckListeners.add(listener)
  return () => previewCheckListeners.delete(listener)
}

/** The preview tab is showing the host's lock page instead of the website. */
export function previewPageLocked(tab: { title: string; loading: boolean }): boolean {
  if (tab.loading) return false
  return tab.title.includes("preview link from the app that holds it")
}

/**
 * Legacy: site Vorschau no longer suppresses the agent browser.
 * Kept so older sync.sh patches that still call these are harmless.
 */
export function openBuildSuppressAgentBrowser(): boolean {
  return false
}

export function setOpenBuildSuppressAgentBrowser(_fn: () => boolean) {
  // no-op
}
