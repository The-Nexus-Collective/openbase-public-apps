import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useOpenBuild } from "./context"
import { t } from "./text"

/** Covers the preview pane while there is nothing to show in it: a link that does not open, or parts that are still being opened or built. */
export function OpenBuildPreviewRecover() {
  const build = useOpenBuild()
  const [box, setBox] = createSignal<{ top: number; left: number; width: number; height: number }>()

  const trial = () => {
    if (!build?.previewShown() || !build.tryable()) return undefined
    const state = build.trial.state()
    return state === "off" || state === "open" ? undefined : state
  }
  const failedSite = () => !!build?.previewFailed() && build.previewShown() && !!build.selected()?.site
  const visible = () => failedSite() || !!trial()
  const text = () => {
    if (trial() === "starting") return t("bundle.view.starting")
    if (trial() === "none") return t("bundle.view.none")
    return t("site.preview.failed")
  }
  const again = () => void (trial() ? build?.trial.start() : build?.reopenPreview())

  createEffect(() => {
    if (!visible()) {
      setBox(undefined)
      return
    }
    const place = () => {
      const panel = document.getElementById("browser-panel")
      if (!panel) {
        setBox(undefined)
        return
      }
      const rect = panel.getBoundingClientRect()
      setBox({ top: rect.top, left: rect.left, width: rect.width, height: rect.height })
    }
    place()
    const timer = window.setInterval(place, 500)
    window.addEventListener("resize", place)
    onCleanup(() => {
      window.clearInterval(timer)
      window.removeEventListener("resize", place)
    })
  })

  return (
    <Show when={visible() && box()}>
      {(rect) => (
        <div
          data-slot="openbuild-preview-recover"
          class="fixed z-30 flex flex-col items-center justify-center gap-3 bg-v2-background-bg-base px-6 text-center"
          style={{
            top: `${rect().top}px`,
            left: `${rect().left}px`,
            width: `${rect().width}px`,
            height: `${rect().height}px`,
          }}
        >
          <p class="max-w-[28ch] text-[13px] leading-[1.45] text-v2-text-text-base">{text()}</p>
          <Show when={failedSite() || trial() === "failed"}>
            <Button size="small" variant="neutral" onClick={again}>
              {t("site.preview.retry")}
            </Button>
          </Show>
        </div>
      )}
    </Show>
  )
}
