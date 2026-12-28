import { createSignal, For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Tooltip } from "@opencode/ui/tooltip"
import type { BundlePart } from "@opencode/gui-plugins/openbase/store"
import type { AppEntry, OpenBuild } from "./context"
import { joinable } from "./entries"
import { t } from "./text"

const kindLabel = (kind: BundlePart["kind"]) => t(kind === "site" ? "bundle.part.site" : "bundle.part.app")

/**
 * What belongs to a bundle. For a single app or website it lists that one alone, and the first one added puts both
 * under one name; closing it before leaves everything as it was.
 */
export function PartsDialog(props: { entry: AppEntry; build: OpenBuild; onClose: () => void }) {
  const [id, setId] = createSignal(props.entry.bundle?.id)
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()
  const bundle = () => props.build.apps()?.bundles?.find((item) => item.id === id())
  const alone = (): BundlePart[] => {
    const single = props.entry.app ?? props.entry.site
    if (!single) return []
    return [{ slug: single.slug, name: single.name, kind: props.entry.site ? "site" : "app", live: single.published, change: true, allow: false }]
  }
  const parts = () => bundle()?.parts ?? (id() ? (props.entry.bundle?.parts ?? alone()) : alone())
  const others = () => joinable(props.build.apps(), parts().map((part) => part.slug))

  const change = async (slug: string, action: () => Promise<unknown>) => {
    if (busy()) return
    setBusy(slug)
    setError(undefined)
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(undefined)
    }
  }
  const add = (slug: string) =>
    change(slug, async () => {
      const known = id()
      if (known) return props.build.changeBundle(known, { add: slug })
      setId(await props.build.createBundle(props.entry.name, [...alone().map((part) => part.slug), slug]))
    })

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("bundle.parts.title", { name: bundle()?.name ?? props.entry.name })} />
      </DialogHeader>
      <DialogBody class="px-4">
        <div class="flex max-h-[60vh] flex-col gap-5 overflow-y-auto text-[13px] leading-[1.5]">
          <p class="text-v2-text-text-muted">{t("bundle.parts.hint")}</p>
          <Show when={parts().length} fallback={<p class="text-v2-text-text-faint">{t("bundle.parts.empty")}</p>}>
            <ul class="flex flex-col gap-1">
              <For each={parts()}>
                {(part) => (
                  <li class="flex min-h-9 items-center gap-2">
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-v2-text-text-base">{part.name}</div>
                      <div class="text-[12px] text-v2-text-text-faint">
                        {kindLabel(part.kind)}
                        <Show when={!part.change}> · {t("bundle.part.locked")}</Show>
                      </div>
                    </div>
                    <Show when={busy() !== part.slug} fallback={<Loader class="size-4" />}>
                      <Show when={id()}>
                        {(known) => (
                          <>
                            <Show when={!part.change && part.allow}>
                              <Button size="small" variant="neutral" disabled={!!busy()} onClick={() => void add(part.slug)}>
                                {t("bundle.part.allow")}
                              </Button>
                            </Show>
                            <Tooltip value={t("bundle.part.remove", { name: part.name })} placement="left">
                              <IconButton
                                variant="ghost-muted"
                                size="small"
                                icon={<Icon name="xmark-small" />}
                                aria-label={t("bundle.part.remove", { name: part.name })}
                                disabled={!!busy()}
                                onClick={() => void change(part.slug, () => props.build.changeBundle(known(), { remove: part.slug }))}
                              />
                            </Tooltip>
                          </>
                        )}
                      </Show>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <section class="flex flex-col gap-1">
            <h3 class="text-[12px] font-medium text-v2-text-text-muted">{t("bundle.add.title")}</h3>
            <Show when={others().length} fallback={<p class="text-v2-text-text-faint">{t("bundle.add.none")}</p>}>
              <ul class="flex flex-col gap-0.5">
                <For each={others()}>
                  {(single) => (
                    <li>
                      <button
                        type="button"
                        aria-label={t("bundle.add", { name: single.name })}
                        disabled={!!busy()}
                        class="flex h-9 w-full items-center gap-2 rounded-[8px] px-2 text-start text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-60"
                        onClick={() => void add(single.slug)}
                      >
                        <Show when={busy() === single.slug} fallback={<Icon name="plus-small" class="text-v2-icon-icon-muted" />}>
                          <Loader class="size-4" />
                        </Show>
                        <span class="min-w-0 flex-1 truncate">{single.name}</span>
                        <span class="text-[12px] text-v2-text-text-faint">{kindLabel(single.kind)}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
          <Show when={error()}>{(message) => <p role="alert" class="text-v2-state-fg-danger">{message()}</p>}</Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="neutral" onClick={props.onClose}>
          {t("bundle.close")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

/** Only the common name goes, so the dialog says what stays. */
export function SeparateDialog(props: { id: string; name: string; build: OpenBuild; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false)
  const confirm = async () => {
    setBusy(true)
    try {
      await props.build.dissolveBundle(props.id)
    } catch (cause) {
      props.build.bridge.fail(cause)
    }
    props.onClose()
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("bundle.split.title", { name: props.name })} />
      </DialogHeader>
      <DialogBody class="px-4">
        <p class="text-[13px] leading-[1.5] text-v2-text-text-base">{t("bundle.split.hint")}</p>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
          {t("app.delete.cancel")}
        </Button>
        <Button variant={busy() ? "loading" : "contrast"} disabled={busy()} onClick={() => void confirm()}>
          {t("bundle.split")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
