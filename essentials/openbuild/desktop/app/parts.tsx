import { createSignal, For, Match, Show, Switch, type JSX } from "solid-js"
import { Key } from "@solid-primitives/keyed"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Menu } from "@opencode/ui/menu"
import { SegmentedControl, SegmentedControlItem } from "@opencode/ui/segmented-control"
import { Tooltip } from "@opencode/ui/tooltip"
import { Changes } from "./changes"
import type { OpenBuild, Part } from "./context"
import { statusOf, workOn, workOnAll, type Kind } from "./entries"
import { AppMark, StatusBadge } from "./look"
import { DeleteDialog, DomainsDialog, OfflineDialog, RenameDialog } from "./part-dialogs"
import { askPublish } from "./publish-dialog"
import { t, when } from "./text"

/** As many as one step names (host/src/whole.rs); what they need comes along. */
const MAX_TOGETHER = 24

const KINDS: readonly Kind[] = ["site", "app"]

/** All websites and apps of the workspace, each kind for itself: what waits to go live, and everything the person can do with each. */
export function Parts(props: { build: OpenBuild }) {
  const dialog = useDialog()
  const [filter, setFilter] = createSignal<"all" | "waiting">("all")
  const waiting = () => props.build.waiting()
  const shown = () => (filter() === "waiting" ? waiting() : props.build.parts())
  // What is not finished would hold the others back.
  const together = () => waiting().filter((part) => !part.unfinished && !part.offline).slice(0, MAX_TOGETHER)

  return (
    <section>
      <h1 class="text-[22px] font-semibold leading-tight tracking-[-0.01em] text-v2-text-text-base">{t("parts.title")}</h1>
      <div class="@container mt-5 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
        <Show when={props.build.parts().length}>
          <SegmentedControl
            class="!h-auto !w-max !items-stretch"
            aria-label={t("parts.filter")}
            value={filter()}
            onChange={(value) => setFilter(value === "waiting" ? "waiting" : "all")}
          >
            <SegmentedControlItem class="!h-auto !flex-none @max-[17rem]:!px-1" value="all">
              {t("parts.filter.all")}
            </SegmentedControlItem>
            <SegmentedControlItem class="!h-auto !flex-auto @max-[17rem]:!px-1" value="waiting">
              <span class="wrap-anywhere whitespace-normal py-1.5 leading-4">{t("parts.filter.waiting", { count: waiting().length })}</span>
            </SegmentedControlItem>
          </SegmentedControl>
        </Show>
        <Show when={together().length > 1}>
          <Button class="ms-auto" size="small" variant="neutral" onClick={() => askPublish(dialog, props.build, workOnAll(together()))}>
            {t("parts.publishAll")}
          </Button>
        </Show>
      </div>
      <Switch>
        <Match when={props.build.appsFailed()}>
          <div class="mt-3 flex items-center gap-3 text-[13px] text-v2-text-text-muted">
            <span>{t("parts.loadFailed")}</span>
            <Button size="small" variant="ghost" onClick={props.build.refresh}>
              {t("apps.reload")}
            </Button>
          </div>
        </Match>
        <Match when={!props.build.apps()}>
          <Loader class="mt-5 size-4" />
        </Match>
        <Match when={true}>
          <For each={KINDS}>
            {(kind) => {
              const some = () => shown().filter((part) => part.kind === kind)
              return (
                <Show when={some().length}>
                  <h2 class="mt-8 text-[13px] font-semibold text-v2-text-text-base">{t(`parts.group.${kind}`)}</h2>
                  <ul class="mt-2 flex flex-col divide-y divide-v2-border-border-muted border-y border-v2-border-border-muted">
                    <Key each={some()} by="key">
                      {(part) => <Row part={part()} build={props.build} />}
                    </Key>
                  </ul>
                </Show>
              )
            }}
          </For>
          <Show when={!shown().length}>
            <p class="mt-5 text-[13px] text-v2-text-text-faint">{t(props.build.parts().length ? "parts.waiting.none" : "parts.empty")}</p>
            <Show when={!props.build.parts().length && (props.build.apps()?.build.canStart ?? true)}>
              <Button class="mt-4 self-start" variant="contrast" onClick={() => props.build.begin()}>
                {t("chats.new")}
              </Button>
            </Show>
          </Show>
        </Match>
      </Switch>
    </section>
  )
}

function Row(props: { part: Part; build: OpenBuild }) {
  const dialog = useDialog()
  const [open, setOpen] = createSignal(false)
  const [opening, setOpening] = createSignal(false)
  const preview = () => {
    setOpening(true)
    void props.build.openPreview(props.part).finally(() => setOpening(false))
  }
  const status = () => statusOf([props.part])
  const more = () => props.part.changes.length > 0 || !!props.part.unfinished
  const publish = () => askPublish(dialog, props.build, workOn(props.part))
  const version = () => {
    const live = props.part.version
    if (live) return t("parts.version", { number: live.number, date: when(live.since) })
    return status() === "changed" ? t("parts.status.live") : undefined
  }
  const connections = () => {
    const { kind, uses, usedBy, built } = props.part
    return [
      ...(uses?.length ? [t("parts.uses", { names: uses.join(", ") })] : uses && built && kind === "site" ? [t("parts.uses.none")] : []),
      ...(usedBy.length ? [t("parts.usedBy", { names: usedBy.join(", ") })] : []),
    ]
  }

  return (
    <li class="py-3">
      <div class="flex items-center gap-3">
        <AppMark tenant={props.build.current()?.tenant ?? ""} app={props.part.app} name={props.part.name} size={32} />
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 items-baseline gap-2">
            <span class="truncate text-[14px] font-medium text-v2-text-text-base">{props.part.name}</span>
            <Show when={props.part.live && props.part.site?.liveUrl}>
              {(url) => (
                <button
                  type="button"
                  class="min-w-0 truncate text-[12px] text-v2-text-text-muted underline-offset-2 hover:text-v2-text-text-base hover:underline"
                  onClick={() => props.build.openLive(props.part.slug, url())}
                >
                  {new URL(url()).host}
                </button>
              )}
            </Show>
          </div>
          <div class="flex flex-wrap items-center gap-x-3 text-[12px] text-v2-text-text-muted">
            <StatusBadge status={status()} label={version()} />
            <Show when={props.part.live && props.part.changes.length}>
              {(count) => <span class="font-medium text-v2-text-text-base">{t("parts.changes", { count: count() })}</span>}
            </Show>
            <Show when={!props.part.live && !props.part.offline && props.part.changes[0]}>
              {(newest) => <span>{t("parts.newest", { date: when(newest().at) })}</span>}
            </Show>
            <Show when={props.part.busy || props.part.building}>
              <span class="inline-flex items-center gap-1.5">
                <Loader class="size-3" />
                {t(props.part.busy ? "parts.busy" : "parts.building")}
              </span>
            </Show>
            <Show when={props.part.unfinished}>
              <span class="font-medium text-v2-state-fg-warning">{t("parts.unfinished")}</span>
            </Show>
          </div>
          <Show when={connections().length}>
            <p class="mt-0.5 text-[12px] leading-[1.5] text-v2-text-text-muted">{connections().join(" · ")}</p>
          </Show>
        </div>
        <Show when={more()}>
          <IconButton
            variant="ghost-muted"
            size="small"
            icon={<Icon name={open() ? "chevron-down" : "chevron-right"} />}
            aria-label={`${t("changes.show")}: ${props.part.name}`}
            aria-expanded={open()}
            onClick={() => setOpen((shown) => !shown)}
          />
        </Show>
        <Show when={props.part.built && !props.part.offline}>
          <Tooltip value={t("parts.preview.title")} placement="bottom">
            <Button size="small" variant="ghost" aria-label={t("parts.preview", { name: props.part.name })} disabled={opening()} onClick={preview}>
              <Show when={opening()}>
                <Loader class="size-3" />
              </Show>
              {t("site.preview")}
            </Button>
          </Tooltip>
        </Show>
        <Show when={props.part.changes.length && !props.part.offline}>
          <Button size="small" variant="neutral" aria-label={t("publish.ask", { name: props.part.name })} onClick={publish}>
            {t("publish")}
          </Button>
        </Show>
        <Actions part={props.part} build={props.build} onPublish={publish} />
      </div>
      <Show when={open() && more()}>
        <div class="mt-3 flex flex-col gap-3 ps-11">
          <Show when={props.part.unfinished}>
            {(mark) => <p class="text-[13px] leading-[1.5] text-v2-text-text-muted">{t("parts.unfinished.hint", { note: mark().note })}</p>}
          </Show>
          <Show when={props.part.changes.length}>
            <Changes changes={props.part.changes} label={t("changes.title")} build={props.build} />
          </Show>
        </div>
      </Show>
    </li>
  )
}

function Actions(props: { part: Part; build: OpenBuild; onPublish: () => void }) {
  const dialog = useDialog()
  // What a dialog is about is settled when it opens: a chat of another workspace may come to the front while it is shown.
  const ask = (Asked: (props: { part: Part; tenant: string; build: OpenBuild; onClose: () => void }) => JSX.Element) => {
    const { part, build } = props
    const tenant = build.current()?.tenant
    if (tenant) void dialog.show(() => <Asked part={part} tenant={tenant} build={build} onClose={() => dialog.close()} />)
  }
  const online = () => {
    const tenant = props.build.current()?.tenant
    if (tenant) void props.build.setOffline(tenant, props.part, false).catch(props.build.bridge.fail)
  }
  const reachable = () => props.part.live && !props.part.offline
  const canRename = () => (props.part.kind === "site" ? !props.part.offline : !!props.part.app?.canRename)

  return (
    <Menu gutter={4} modal={false} placement="bottom-end">
      <Menu.Trigger as={IconButton} variant="ghost-muted" size="small" icon={<Icon name="outline-dots" />} aria-label={t("parts.menu", { name: props.part.name })} />
      <Menu.Portal>
        <Menu.Content>
          <Show when={!props.part.offline}>
            <Menu.Item onSelect={() => props.build.chatAbout(props.part)}>{t("parts.chat")}</Menu.Item>
          </Show>
          <Show when={reachable()}>
            <Menu.Item onSelect={() => props.build.openLive(props.part.slug, props.part.site?.liveUrl ?? null, props.part.site?.managePath)}>{t("parts.view")}</Menu.Item>
          </Show>
          <Menu.Separator />
          <Show when={!props.part.offline}>
            <Menu.Item onSelect={props.onPublish}>{t("publish")}</Menu.Item>
            <Menu.Item onSelect={() => askPublish(dialog, props.build, workOn(props.part), true)}>{t("parts.earlier")}</Menu.Item>
          </Show>
          <Show when={canRename()}>
            <Menu.Item onSelect={() => ask(RenameDialog)}>{t("app.rename")}</Menu.Item>
          </Show>
          <Show when={props.part.kind === "site"}>
            <Menu.Item onSelect={() => ask(DomainsDialog)}>{t("site.domains")}</Menu.Item>
            <Show when={props.build.isAdmin()}>
              <Show
                when={props.part.offline}
                fallback={
                  <Menu.Item onSelect={() => ask(OfflineDialog)}>{t("site.offline")}</Menu.Item>
                }
              >
                <Menu.Item onSelect={online}>{t("site.online")}</Menu.Item>
              </Show>
            </Show>
          </Show>
          <Menu.Separator />
          <Menu.Item onSelect={() => void props.build.manageWork(workOn(props.part))}>{t("manage.open")}</Menu.Item>
          <Show when={props.part.directory}>
            {(directory) => <Menu.Item onSelect={() => props.build.reveal(directory())}>{t("app.reveal")}</Menu.Item>}
          </Show>
          <Show when={props.part.kind === "app"}>
            <Menu.Item class="text-v2-state-fg-danger" onSelect={() => ask(DeleteDialog)}>
              {t("app.delete")}
            </Menu.Item>
          </Show>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )
}
