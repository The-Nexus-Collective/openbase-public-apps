import { openBuildBridge, type OpenBuildTextKey } from "@opencode/gui-plugins/openbase/store"

/** OpenBuild's strings, in the `openbase` plugin's catalog (en, de, pl, no). */
export function t(key: OpenBuildTextKey, params?: Record<string, string | number>): string {
  return openBuildBridge()?.t(key, params) ?? ""
}

/** Why the person may not build here, from the platform's reason. */
export function buildRefusal(reason: string | null): string {
  if (reason === "trial") return t("build.trial")
  if (reason === "members_off") return t("build.members")
  return t("build.off")
}

/** A moment in the language of the window. */
export function when(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(document.documentElement.lang || "en", { dateStyle: "medium", timeStyle: "short" })
}

/** One of these, in the language of the window. */
export function either(names: readonly string[]): string {
  return new Intl.ListFormat(document.documentElement.lang || "en", { type: "disjunction" }).format(names)
}

/** Why a delete was refused, from the reason the platform sent back. */
export function deleteRefusal(reason: string | undefined): string {
  if (reason === "admin") return t("app.delete.admin")
  if (reason === "retained") return t("app.delete.retained")
  if (reason === "revision") return t("app.delete.revision")
  if (reason === "retained,revision" || reason === "revision,retained") return t("app.delete.both")
  return t("app.delete.blocked")
}
