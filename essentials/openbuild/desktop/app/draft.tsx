import { Show } from "solid-js"
import { useOpenBuild } from "./context"
import { AppMark } from "./look"
import { t } from "./text"

/** Heads a new chat, where OpenCode shows its wordmark. A draft from before in an app's own folder names that app. */
export function OpenBuildDraftHeading() {
  const build = useOpenBuild()
  const work = () => build?.selected()

  return (
    <div class="flex flex-col items-center gap-4 text-center">
      <Show when={work()}>{(current) => <AppMark tenant={build?.current()?.tenant ?? ""} app={current().app} name={current().name} size={48} />}</Show>
      <h1 class="text-balance text-[22px] font-medium leading-tight tracking-[-0.01em] text-v2-text-text-base">
        <Show when={work()} fallback={t("draft.new")}>
          {(current) => t(current().site ? "draft.site" : "draft.app", { name: current().name })}
        </Show>
      </h1>
    </div>
  )
}
