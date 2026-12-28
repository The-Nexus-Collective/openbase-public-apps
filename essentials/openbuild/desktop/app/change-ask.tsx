import { createResource, createSignal, For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { DockPrompt } from "@opencode/session-ui/dock-prompt"
import { useOpenBuild, type OpenBuild } from "./context"
import { t } from "./text"

/**
 * What the agent asks before it changes apps and websites that existed before its chat (ADR 0133), above the message
 * field of the chat that asks. Only this click answers; a message in the chat does not.
 */
export function OpenBuildChangeAsk() {
  const build = useOpenBuild()
  const question = () => {
    const asking = build?.current()?.asking
    return asking && asking.chat === build?.routeKey() ? asking.question : undefined
  }
  return <Show when={build && question()} keyed>{(id) => <Ask build={build!} id={id} />}</Show>
}

function Ask(props: { build: OpenBuild; id: string }) {
  const tenant = props.build.current()!.tenant
  const [ask] = createResource(() => props.build.bridge.question(tenant, props.id).catch((cause) => void props.build.bridge.fail(cause)))
  const [busy, setBusy] = createSignal(false)
  const answer = async (allow: boolean) => {
    setBusy(true)
    try {
      await props.build.bridge.answer(tenant, props.id, allow)
    } catch (cause) {
      props.build.bridge.fail(cause)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={ask()}>
      {(asked) => (
        <div class="mb-2" role="group" aria-labelledby="openbuild-ask-title">
          <DockPrompt
            kind="permission"
            header={
              <div data-slot="permission-header-title" id="openbuild-ask-title">
                {asked().parts.length === 1 ? t("ask.title.one", { name: asked().parts[0]!.name }) : t("ask.title.many", { count: asked().parts.length })}
              </div>
            }
            footer={
              <>
                <div />
                <div data-slot="permission-footer-actions">
                  <Button variant="ghost" size="normal" disabled={busy()} onClick={() => void answer(false)}>
                    {t("ask.no")}
                  </Button>
                  <Button variant="submit" size="normal" disabled={busy()} onClick={() => void answer(true)}>
                    {t("ask.yes")}
                  </Button>
                </div>
              </>
            }
          >
            <div class="flex max-h-[40vh] flex-col gap-3 overflow-y-auto text-[13px] leading-[1.5]">
              <p class="text-v2-text-text-base">{asked().reason}</p>
              <ul class="flex flex-col gap-1">
                <For each={asked().parts}>
                  {(part) => (
                    <li class="flex items-start gap-2">
                      <Icon name={part.kind === "site" ? "outline-globe" : "window-cursor"} class="mt-0.5 shrink-0 text-v2-icon-icon-muted" />
                      <span class="min-w-0 text-v2-text-text-base">
                        {part.name}
                        <Show when={part.usedBy.length || part.live}>
                          <span class="text-v2-text-text-muted">
                            {" · "}
                            {part.usedBy.length ? t("ask.usedBy", { names: part.usedBy.join(", ") }) : t("ask.live")}
                          </span>
                        </Show>
                      </span>
                    </li>
                  )}
                </For>
              </ul>
              <p class="text-[12px] text-v2-text-text-muted">{t("ask.hint")}</p>
            </div>
          </DockPrompt>
        </div>
      )}
    </Show>
  )
}
