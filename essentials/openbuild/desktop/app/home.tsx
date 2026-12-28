import { createSignal, For, Match, Show, Switch, type ParentProps } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { useOpenBuild, type AppEntry, type OpenBuild } from "./context"
import { entryStatus } from "./entries"
import { spaced } from "./dictation"
import { Microphone } from "./microphone"
import { AppMark, StatusBadge } from "./look"
import { buildRefusal, t } from "./text"

/** The workspace's start: describe a new app, or continue one of its apps. */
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
  const [text, setText] = createSignal("")
  const [starting, setStarting] = createSignal(false)
  const [dictating, setDictating] = createSignal(false)
  let field!: HTMLTextAreaElement
  const listing = () => props.build.apps()
  const canStart = () => listing()?.build.canStart ?? true
  const together = () => props.build.together()
  const apps = () =>
    [...props.build.entries().building, ...props.build.entries().published].filter((entry) => entry.app || entry.site || entry.bundle)

  const start = async () => {
    if (dictating() || starting() || !text().trim()) return
    setStarting(true)
    try {
      await props.build.newApp(text())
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
              placeholder={t(together() ? "home.placeholder.any" : "home.placeholder")}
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
                  {t(together() ? "home.start.any" : "home.start")}
                </Button>
              </div>
            </div>
          </div>
          <p class="mt-3 flex items-center gap-1.5 text-[12px] text-v2-text-text-faint">
            <Icon name="info" class="shrink-0" />
            <span>{t("home.hint")}</span>
          </p>
        </Show>
        <h2 class="mt-14 text-[12px] font-medium uppercase tracking-[0.06em] text-v2-text-text-faint">{t(together() ? "home.built" : "home.apps")}</h2>
        <Show
          when={apps().length > 0}
          fallback={<p class="mt-3 text-[13px] text-v2-text-text-faint">{t(together() ? "home.built.empty" : "home.apps.empty")}</p>}
        >
          <div class="mt-3 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
            <For each={apps()}>{(entry) => <AppCard entry={entry} build={props.build} />}</For>
          </div>
        </Show>
      </div>
    </div>
  )
}

function AppCard(props: { entry: AppEntry; build: OpenBuild }) {
  return (
    <button
      type="button"
      class="group flex flex-col items-start gap-3 rounded-[12px] border border-v2-border-border-muted bg-v2-background-bg-base p-4 text-start transition-[border-color,box-shadow] hover:border-v2-border-border-base hover:shadow-[var(--v2-elevation-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-v2-border-border-focus"
      onClick={() => void props.build.open(props.entry)}
    >
      <div class="flex w-full items-center gap-3">
        <AppMark tenant={props.build.current()?.tenant ?? ""} app={props.entry.app} name={props.entry.name} size={36} existing />
        <div class="min-w-0 flex-1">
          <div class="truncate text-[14px] font-medium text-v2-text-text-base">{props.entry.name}</div>
          <StatusBadge status={entryStatus(props.entry)} />
        </div>
      </div>
      <Show when={props.entry.app?.description}>
        {(description) => <p class="line-clamp-2 text-[12.5px] leading-[1.5] text-v2-text-text-muted">{description()}</p>}
      </Show>
      <Show when={props.entry.bundle?.parts.length ? props.entry.bundle.parts : undefined}>
        {(parts) => (
          <p class="line-clamp-2 text-[12.5px] leading-[1.5] text-v2-text-text-muted">
            {parts()
              .map((part) => part.name)
              .join(" · ")}
          </p>
        )}
      </Show>
      <span class="mt-auto inline-flex items-center gap-1 text-[12px] font-medium text-v2-text-text-faint group-hover:text-v2-text-text-base">
        {t("home.continue")}
        <Icon name="arrow-right" class="size-3.5" />
      </span>
    </button>
  )
}
