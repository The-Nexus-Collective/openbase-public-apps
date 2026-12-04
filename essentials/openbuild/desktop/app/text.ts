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
