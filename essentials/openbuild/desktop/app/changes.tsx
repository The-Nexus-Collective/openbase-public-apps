import { createSignal, For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import type { Change } from "@opencode/gui-plugins/openbase/store"
import type { OpenBuild } from "./context"
import { t, when } from "./text"

/** As many as a person reads at a glance; an app that never went live has every version since it began. */
const AT_FIRST = 5

/** What is not live yet, each with when, and the chat it came from or who asked for it. */
export function Changes(props: { changes: readonly Change[]; label: string; build: OpenBuild; onLeave?: () => void }) {
  const [all, setAll] = createSignal(false)
  // Versions from before changes were described would only repeat that nobody knows what they did.
  const told = () => props.changes.filter((change) => change.what.length > 0)
  const untold = () => props.changes.length - told().length
  const shown = () => (all() ? told() : told().slice(0, AT_FIRST))

  return (
    <div class="flex flex-col items-start gap-2 text-[13px] leading-[1.45]">
      <ul aria-label={props.label} class="flex w-full flex-col gap-2 empty:hidden">
        <For each={shown()}>
          {(change) => (
            <li>
              <p class="break-words text-v2-text-text-base">{change.what.join(" · ")}</p>
              <p class="flex flex-wrap items-baseline gap-x-1.5 text-[12px] text-v2-text-text-muted">
                <span>{when(change.at)}</span>
                <Origin change={change} build={props.build} onLeave={props.onLeave} />
              </p>
            </li>
          )}
        </For>
      </ul>
      <Show when={shown().length < told().length}>
        <Button size="small" variant="ghost-muted" onClick={() => setAll(true)}>
          {t("changes.more", { count: told().length - shown().length })}
        </Button>
      </Show>
      <Show when={untold()}>{(count) => <p class="text-[12px] text-v2-text-text-muted">{t("changes.unnamed", { count: count() })}</p>}</Show>
    </div>
  )
}

function Origin(props: { change: Change; build: OpenBuild; onLeave?: () => void }) {
  // The chat may have run on another computer, or lie further back than the sidebar has loaded.
  const chat = () => (props.change.mine && props.change.chat ? props.build.chatById(props.change.chat) : undefined)
  return (
    <Show when={chat()} fallback={<span>{props.change.mine ? t("changes.mine") : props.change.by}</span>}>
      {(session) => (
        <button
          type="button"
          class="max-w-full truncate rounded-[4px] text-start underline decoration-v2-border-border-strong underline-offset-2 hover:text-v2-text-text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-v2-border-border-focus"
          onClick={() => {
            props.onLeave?.()
            props.build.openChat(session())
          }}
        >
          {props.build.chatTitle(session())}
        </button>
      )}
    </Show>
  )
}
