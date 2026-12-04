/** Where OpenBuild keeps whether the person switched on the technical view, per computer. */
export const OPENBUILD_TECHNICAL_KEY = "openbuild.technical"

/** Whether the technical view is on: terminal, files, changes and sources. It applies when the window loads. */
export function openBuildTechnical(): boolean {
  try {
    return globalThis.localStorage?.getItem(OPENBUILD_TECHNICAL_KEY) === "1"
  } catch {
    return false
  }
}

/** Built-ins OpenBuild never runs: OpenBase.one pairs, updates and reaches machines itself, or nobody does. */
export const OPENBUILD_NEVER = new Set(["pairing", "updater", "ssh", "wsl", "microsoft-office", "debug"])

/** Built-ins of the technical view; the context meter counts tokens and dollars, the workspace pays in credit. */
export const OPENBUILD_TECHNICAL = new Set(["terminal", "file", "review", "sources", "context"])
