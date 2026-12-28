import { createSignal, Match, onMount, Show, Switch, type ParentProps } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { useOpenBuild, type OpenBuild } from "./context"
import { spaced } from "./dictation"
import { Microphone } from "./microphone"
import { Parts } from "./parts"
import { buildRefusal, t } from "./text"

/** The workspace's start: say what is needed, or look after what was built. */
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
  const [text, setText] = createSignal("")
  const [starting, setStarting] = createSignal(false)
  const [dictating, setDictating] = createSignal(false)
  let field!: HTMLTextAreaElement
  const listing = () => props.build.apps()
  const canStart = () => listing()?.build.canStart ?? true

  const start = async () => {
    if (dictating() || starting() || !text().trim()) return
    setStarting(true)
    try {
      await props.build.begin(text())
      setText("")
    } finally {
      setStarting(false)
    }
  }

  const rebuild = () => {
    const prompt = t("home.rebuild.prompt")
    setText(prompt)
    field.focus()
    const at = prompt.indexOf("[")
    const end = prompt.indexOf("]", at)
    if (at >= 0 && end > at) field.setSelectionRange(at, end + 1)
  }

  return (
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto flex w-full max-w-[760px] flex-col px-8 pb-16 pt-[min(14vh,120px)]">
        <h1 class="text-[26px] font-semibold leading-tight tracking-[-0.01em] text-v2-text-text-base">
          {t("home.title", { workspace: props.build.current()?.name ?? "" })}
        </h1>
        <Show
          when={canStart()}
          fallback={
            <p class="mt-5 rounded-[10px] bg-v2-background-bg-layer-01 px-4 py-3 text-[13px] leading-[1.55] text-v2-text-text-muted">
              {buildRefusal(listing()?.build.reason ?? null)}
            </p>
          }
        >
          <div class="mt-6 rounded-[14px] border border-v2-border-border-base bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)] transition-colors focus-within:border-v2-border-border-strong">
            <textarea
              ref={field}
              rows={4}
              value={text()}
              placeholder={t("home.placeholder")}
              class="block max-h-[40vh] min-h-[112px] w-full resize-none bg-transparent px-4 pb-2 pt-3.5 text-[14px] leading-[1.55] text-v2-text-text-base outline-none placeholder:text-v2-text-text-faint"
              onInput={(event) => setText(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  void start()
                }
              }}
            />
            <div class="flex flex-wrap items-center gap-2 px-3 pb-3">
              <Button variant="ghost-muted" size="small" icon="window-cursor" disabled={dictating()} onClick={rebuild}>
                {t("home.rebuild")}
              </Button>
              <div class="ms-auto flex items-center gap-2">
                <Show when={!starting()}>
                  <Microphone
                    busy={setDictating}
                    insert={(words) => {
                      const { selectionStart, selectionEnd, value } = field
                      field.setRangeText(spaced(words, value, selectionStart, selectionEnd), selectionStart, selectionEnd, "end")
                      setText(field.value)
                      field.focus()
                    }}
                  />
                </Show>
                <Button variant={starting() ? "loading" : "contrast"} disabled={!text().trim() || starting() || dictating()} onClick={() => void start()}>
                  {t("home.start")}
                </Button>
              </div>
            </div>
          </div>
          <p class="mt-3 flex items-center gap-1.5 text-[12px] text-v2-text-text-faint">
            <Icon name="info" class="shrink-0" />
            <span>{t("home.hint")}</span>
          </p>
        </Show>
        <Parts build={props.build} />
      </div>
    </div>
  )
}
