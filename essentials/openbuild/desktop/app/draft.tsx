import { Show } from "solid-js"
import { useOpenBuild } from "./context"
import { AppMark } from "./look"
import { t } from "./text"

/** Heads a new chat with the app it changes, where OpenCode shows its wordmark. */
export function OpenBuildDraftHeading() {
  const build = useOpenBuild()
  const entry = () => build?.selected()
  const tenant = () => build?.current()?.tenant ?? ""

  return (
    <div class="flex flex-col items-center gap-4 text-center">
      <AppMark tenant={tenant()} app={entry()?.app} name={entry()?.name ?? ""} size={48} />
      <h1 class="text-balance text-[22px] font-medium leading-tight tracking-[-0.01em] text-v2-text-text-base">
        <Show when={entry()?.app} fallback={t("draft.new")}>
          {(app) => t("draft.app", { name: app().name })}
        </Show>
      </h1>
    </div>
  )
}
