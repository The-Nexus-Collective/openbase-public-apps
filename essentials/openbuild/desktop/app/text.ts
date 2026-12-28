import { openBuildBridge, type BuildableSite, type OpenBuildTextKey } from "@opencode/gui-plugins/openbase/store"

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

/** Where a website is looked after: in OpenWebsite, or on its own page once it belongs to the workspace itself (ADR 0126). */
export function manageSiteLabel(site: Pick<BuildableSite, "managePath">): string {
  return t(site.managePath.startsWith("/apps/openwebsite/") ? "site.openWebsite" : "app.delete.open")
}

/** Why a delete was refused, from the reason the platform sent back. */
export function deleteRefusal(reason: string | undefined): string {
  if (reason === "admin") return t("app.delete.admin")
  if (reason === "retained") return t("app.delete.retained")
  if (reason === "revision") return t("app.delete.revision")
  if (reason === "retained,revision" || reason === "revision,retained") return t("app.delete.both")
  return t("app.delete.blocked")
}
