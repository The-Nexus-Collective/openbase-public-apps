import { Match, onMount, Show, Switch, type ParentProps } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Loader } from "@opencode/ui/loader"
import { useOpenBuild, type OpenBuild } from "./context"
import { Parts } from "./parts"
import { t } from "./text"

/** The workspace's start: what there is, what of it is not live yet, and what the person can do with it. A wish begins in a new chat. */
export function OpenBuildHome() {
  const build = useOpenBuild()

  return (
    <div
      data-slot="openbuild-home"
      class="mx-[var(--shell-inline-inset,8px)] mb-[var(--shell-bottom-inset,8px)] mt-[var(--shell-top-inset,8px)] flex min-h-0 flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]"
    >
      <Show when={build}>
        {(b) => (
          <Switch>
            <Match when={b().current()?.phase === "failed"}>
              <Centered>
                <p class="text-[14px] text-v2-text-text-muted">{t("workspace.failed", { workspace: b().current()?.name ?? "" })}</p>
                <Button
                  variant="neutral"
                  onClick={() => {
                    const tenant = b().current()?.tenant
                    if (tenant) void b().bridge.connect(tenant)
                  }}
                >
                  {t("workspace.retry")}
                </Button>
              </Centered>
            </Match>
            <Match when={!b().ready()}>
              <Centered>
                <Loader class="size-5" />
                <p class="text-[13px] text-v2-text-text-muted">{t("workspace.starting", { workspace: b().current()?.name ?? "" })}</p>
              </Centered>
            </Match>
            <Match when={true}>
              <Show when={b().current()?.tenant} keyed>
                {(_tenant) => <Overview build={b()} />}
              </Show>
            </Match>
          </Switch>
        )}
      </Show>
    </div>
  )
}

function Centered(props: ParentProps) {
  return <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">{props.children}</div>
}

function Overview(props: { build: OpenBuild }) {
  // Others work in the same workspace: who opens the overview sees what is true now.
  onMount(() => props.build.refreshParts())

  return (
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto flex w-full max-w-[760px] flex-col px-8 pb-16 pt-14">
        <Parts build={props.build} />
      </div>
    </div>
  )
}
