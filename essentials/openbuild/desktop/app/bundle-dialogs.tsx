import { createSignal, For, Show, type JSX } from "solid-js"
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

/**
 * What belongs to a bundle. For a single app or website it lists that one alone, and the first one added puts both
 * under one name; closing it before leaves everything as it was.
 */
export function PartsDialog(props: { entry: AppEntry; build: OpenBuild; onClose: () => void }) {
  const [id, setId] = createSignal(props.entry.bundle?.id)
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()
  const bundle = () => props.build.apps()?.bundles.find((item) => item.id === id())
  const alone = (): BundlePart[] => {
    const single = props.entry.app ?? props.entry.site
    if (!single) return []
    return [{ slug: single.slug, name: single.name, kind: props.entry.site ? "site" : "app", live: single.published, change: true, allow: false }]
  }
  const parts = () => bundle()?.parts ?? (id() ? (props.entry.bundle?.parts ?? alone()) : alone())
  const built = () => parts().filter((part) => part.change)
  const used = () => parts().filter((part) => !part.change)
  const others = () => joinable(props.build.apps(), parts().map((part) => part.slug))
  const usable = (slug: string) => !!props.build.apps()?.usable.some((app) => app.slug === slug)

  const change = async (slug: string, action: (bundle: string) => Promise<unknown>) => {
    if (busy()) return
    setBusy(slug)
    setError(undefined)
    try {
      const known = id() ?? (await props.build.createBundle(props.entry.name, alone().map((part) => part.slug)))
      setId(known)
      await action(known)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(undefined)
    }
  }
  const add = (slug: string) => change(slug, (known) => props.build.changeBundle(known, { add: slug }))
  const use = (slug: string) => change(slug, (known) => props.build.changeBundle(known, { use: slug }))
  const remove = (slug: string) => change(slug, (known) => props.build.changeBundle(known, { remove: slug }))

  const Row = (row: { name: string; kind: BundlePart["kind"]; slug: string; children: JSX.Element }) => (
    <li class="flex min-h-9 items-center gap-2">
      <Icon name={row.kind === "site" ? "outline-globe" : "window-cursor"} class="shrink-0 text-v2-icon-icon-muted" />
      <span class="min-w-0 flex-1 truncate text-v2-text-text-base">{row.name}</span>
      <Show when={busy() !== row.slug} fallback={<Loader class="size-4" />}>
        {row.children}
      </Show>
    </li>
  )
  const Remove = (row: { part: BundlePart }) => (
    <Show when={id()}>
      <Tooltip value={t("bundle.part.remove", { name: row.part.name })} placement="left">
        <IconButton
          variant="ghost-muted"
          size="small"
          icon={<Icon name="xmark-small" />}
          aria-label={t("bundle.part.remove", { name: row.part.name })}
          disabled={!!busy()}
          onClick={() => void remove(row.part.slug)}
        />
      </Tooltip>
    </Show>
  )

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("bundle.parts.title", { name: bundle()?.name ?? props.entry.name })} />
      </DialogHeader>
      <DialogBody class="px-4">
        <div class="flex max-h-[60vh] flex-col gap-5 overflow-y-auto text-[13px] leading-[1.5]">
          <Group title={t("bundle.built")} hint={t("bundle.built.hint")}>
            <For each={built()} fallback={<li class="text-v2-text-text-faint">{t("bundle.parts.empty")}</li>}>
              {(part) => (
                <Row name={part.name} kind={part.kind} slug={part.slug}>
                  <Show when={id() && usable(part.slug)}>
                    <Button size="small" variant="ghost" disabled={!!busy()} onClick={() => void use(part.slug)}>
                      {t("bundle.part.use")}
                    </Button>
                  </Show>
                  <Remove part={part} />
                </Row>
              )}
            </For>
          </Group>
          <Show when={used().length}>
            <Group title={t("bundle.used")} hint={t("bundle.used.hint")}>
              <For each={used()}>
                {(part) => (
                  <Row name={part.name} kind={part.kind} slug={part.slug}>
                    <Show when={part.allow}>
                      <Button size="small" variant="ghost" disabled={!!busy()} onClick={() => void add(part.slug)}>
                        {t("bundle.add.build")}
                      </Button>
                    </Show>
                    <Remove part={part} />
                  </Row>
                )}
              </For>
            </Group>
          </Show>
          <Group title={t("bundle.add.title")}>
            <For each={others()} fallback={<li class="text-v2-text-text-faint">{t("bundle.add.none")}</li>}>
              {(single) => (
                <Row name={single.name} kind={single.kind} slug={single.slug}>
                  <Show when={single.build}>
                    <Button size="small" variant="ghost" aria-label={t("bundle.add.build.name", { name: single.name })} disabled={!!busy()} onClick={() => void add(single.slug)}>
                      {t("bundle.add.build")}
                    </Button>
                  </Show>
                  <Show when={single.use}>
                    <Button size="small" variant="ghost" aria-label={t("bundle.add.use.name", { name: single.name })} disabled={!!busy()} onClick={() => void use(single.slug)}>
                      {t("bundle.add.use")}
                    </Button>
                  </Show>
                </Row>
              )}
            </For>
          </Group>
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

function Group(props: { title: string; hint?: string; children: JSX.Element }) {
  return (
    <section class="flex flex-col gap-1">
      <h3 class="font-medium text-v2-text-text-base">{props.title}</h3>
      <Show when={props.hint}>{(hint) => <p class="text-[12px] text-v2-text-text-muted">{hint()}</p>}</Show>
      <ul class="flex flex-col">{props.children}</ul>
    </section>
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
