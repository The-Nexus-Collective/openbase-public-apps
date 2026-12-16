import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { Tooltip } from "@opencode/ui/tooltip"
import { usePlatform } from "@/runtime/platform/platform"
import { useOpenBuild } from "./context"
import { beginDictation, type Phase } from "./dictation"
import { t } from "./text"

export function Microphone(props: { insert: (text: string) => void; busy: (active: boolean) => void; scope?: object }) {
  const build = useOpenBuild()
  const platform = usePlatform()
  const [phase, setPhase] = createSignal<Phase>("idle")
  const [seconds, setSeconds] = createSignal(0)
  const tenant = createMemo(() => build?.current()?.tenant)
  const route = createMemo(() => build?.routeKey())
  const scope = createMemo(() => props.scope)
  let attempt: ReturnType<typeof beginDictation> | undefined

  const cancel = () => attempt?.cancel()
  createEffect(on([tenant, scope, route], cancel, { defer: true }))
  onCleanup(cancel)

  createEffect(() => {
    if (phase() !== "recording") return
    const start = performance.now()
    setSeconds(0)
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 250)
    onCleanup(() => clearInterval(timer))
  })

  function start() {
    const id = tenant()
    if (!id || !build || phase() !== "idle") return
    const bridge = build.bridge
    attempt = beginDictation({
      available: () => bridge.canDictate(id),
      permission: () => platform.requestMicrophone?.() ?? Promise.resolve(true),
      transcribe: (audio, ms) => bridge.transcribe(id, audio, ms),
      insert: props.insert,
      fail: (reason) => bridge.fail(new Error(t(`voice.${reason}`))),
      phase(next) {
        if (next === "idle") attempt = undefined
        setPhase(next)
        props.busy(next !== "idle")
      },
    })
  }

  const recording = () => phase() === "recording"
  const offerUpload = () => phase() === "retry" || phase() === "interrupted"
  const waiting = () => phase() === "starting" || phase() === "transcribing"
  const discardLabel = () => (phase() === "transcribing" ? t("voice.stopWaiting") : t("voice.cancel"))
  const label = () => {
    if (phase() === "starting") return t("voice.starting")
    if (phase() === "transcribing") return t("voice.transcribing")
    if (phase() === "retry") return t("voice.retry")
    if (phase() === "interrupted") return t("voice.sendPartial")
    return recording() ? t("voice.finish") : t("voice.start")
  }
  const button =
    "inline-flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-v2-background-bg-layer-01 focus-visible:outline-2"
  return (
    <Show when={tenant()}>
      <div class="me-1 flex shrink-0 items-center gap-1 text-v2-text-text-muted">
        <Show when={phase() !== "idle"}>
          <button type="button" class={button} title={discardLabel()} aria-label={discardLabel()} onClick={cancel}>
            <Icon name="close" />
          </button>
        </Show>
        <Show when={recording()}>
          <span class="text-[12px] tabular-nums text-v2-state-fg-danger">
            {Math.floor(seconds() / 60)}:{String(seconds() % 60).padStart(2, "0")}
          </span>
        </Show>
        <span class="sr-only" role="status">
          {phase() !== "idle" ? label() : ""}
        </span>
        <Show when={offerUpload()}>
          <button
            type="button"
            class="h-8 rounded-lg px-2 text-[12px] font-medium text-v2-text-text-base hover:bg-v2-background-bg-layer-01"
            title={phase() === "retry" ? t("voice.retryable") : t("voice.interrupted")}
            onClick={() => attempt?.retry()}
          >
            {label()}
          </button>
        </Show>
        <Show when={!offerUpload()}>
          <Tooltip value={label()}>
            <button
              type="button"
              class={button}
              classList={{ "text-v2-state-fg-danger": recording() }}
              aria-label={label()}
              aria-busy={waiting()}
              disabled={waiting()}
              onClick={() => (recording() ? attempt?.finish() : start())}
            >
              <Show when={!waiting()} fallback={<Loader class="size-4" />}>
                <Show when={!recording()} fallback={<Icon name="stop" />}>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    aria-hidden="true"
                  >
                    <rect x="9" y="2" width="6" height="13" rx="3" />
                    <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
                  </svg>
                </Show>
              </Show>
            </button>
          </Tooltip>
        </Show>
      </div>
    </Show>
  )
}
