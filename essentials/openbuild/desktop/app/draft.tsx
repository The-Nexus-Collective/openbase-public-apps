import { useOpenBuild } from "./context"
import { AppMark } from "./look"
import { t } from "./text"

/** Heads a new chat with the app or website it changes, where OpenCode shows its wordmark. */
export function OpenBuildDraftHeading() {
  const build = useOpenBuild()
  const entry = () => build?.selected()
  const tenant = () => build?.current()?.tenant ?? ""
  const heading = () => {
    const current = entry()
    if (current?.site) return t("draft.site", { name: current.site.name || current.name })
    if (current?.app) return t("draft.app", { name: current.app.name })
    if (current?.bundle) return t("draft.app", { name: current.name })
    return t(build?.together() ? "draft.new.any" : "draft.new")
  }

  return (
    <div class="flex flex-col items-center gap-4 text-center">
      <AppMark
        tenant={tenant()}
        app={entry()?.app}
        name={entry()?.name ?? ""}
        size={48}
        existing={!!(entry()?.app || entry()?.site || entry()?.bundle)}
      />
      <h1 class="text-balance text-[22px] font-medium leading-tight tracking-[-0.01em] text-v2-text-text-base">{heading()}</h1>
    </div>
  )
}
