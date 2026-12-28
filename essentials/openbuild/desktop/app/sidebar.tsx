import { createEffect, createSignal, For, Match, Show, Switch, type JSX } from "solid-js"
import type { SessionInfo } from "@opencode/client/promise"
import { Key } from "@solid-primitives/keyed"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Menu } from "@opencode/ui/menu"
import { Tooltip } from "@opencode/ui/tooltip"
import { WORKSPACE_PICKER_KEY, type BridgeWorkspace } from "@opencode/gui-plugins/openbase/store"
import { useSettingsDialog } from "@/settings/command"
import { useLayout } from "@/shell/state/layout"
import { useOpenBuild, type OpenBuild } from "./context"
import { Mark } from "./look"
import { buildRefusal, t } from "./text"

export const RAIL_WIDTH = 64
export const PANEL_WIDTH = 256

/** The workspaces as every OpenBase.one program shows them, and the chats of the current one. */
export function OpenBuildSidebar() {
  const build = useOpenBuild()

  return (
    <Show when={build}>
      {(b) => (
        <aside data-slot="openbuild-sidebar" class="relative z-10 flex h-full min-h-0 shrink-0" style={{ width: `${RAIL_WIDTH + PANEL_WIDTH}px` }}>
          <WorkspaceRail build={b()} />
          <ChatsPanel build={b()} />
        </aside>
      )}
    </Show>
  )
}

function WorkspaceRail(props: { build: OpenBuild }) {
  const openSettings = useSettingsDialog()
  const person = () => props.build.bridge.state()?.person
  const run = (action: () => Promise<unknown>) => void action().catch(props.build.bridge.fail)

  return (
    <nav
      data-slot="openbuild-rail"
      aria-label={t("apps.menu")}
      class="flex min-h-0 shrink-0 flex-col items-center gap-2 pb-3 pt-1"
      style={{ width: `${RAIL_WIDTH}px` }}
    >
      <div class="flex min-h-0 w-full flex-col items-center gap-2 overflow-y-auto py-1">
        <For each={props.build.workspaces()}>
          {(workspace) => (
            <WorkspaceButton
              workspace={workspace}
              current={props.build.current()?.tenant === workspace.tenant}
              onSelect={() => props.build.select(workspace.tenant)}
            />
          )}
        </For>
        <Tooltip value={t("workspace.add")} placement="right">
          <button
            type="button"
            aria-label={t("workspace.add")}
            disabled={props.build.bridge.state()?.busy}
            class="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-dashed border-v2-border-border-base text-v2-icon-icon-muted transition-colors hover:border-v2-border-border-strong hover:text-v2-icon-icon-base disabled:opacity-60"
            onClick={() => run(() => props.build.bridge.addWorkspace())}
          >
            <Show when={props.build.bridge.state()?.busy} fallback={<Icon name="plus" />}>
              <Loader class="size-4" />
            </Show>
          </button>
        </Tooltip>
      </div>
      <div class="flex-1" />
      <Menu gutter={6} modal={false} placement="right-end">
        <Menu.Trigger
          as="button"
          type="button"
          aria-label={t("account.menu")}
          class="rounded-full outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-v2-text-text-base"
        >
          <Mark label={person()?.initials ?? "?"} color={person()?.color ?? "#64748b"} size={32} radius={16} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content class="min-w-[220px]">
            <Show when={person()}>
              {(p) => (
                <Menu.Group>
                  <Menu.GroupLabel>{p().name}</Menu.GroupLabel>
                </Menu.Group>
              )}
            </Show>
            <Menu.Item onSelect={openSettings}>{t("account.settings")}</Menu.Item>
            <Menu.Separator />
            <Menu.Item onSelect={() => run(() => props.build.bridge.signOut())}>{t("account.signOut")}</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </nav>
  )
}

function WorkspaceButton(props: { workspace: BridgeWorkspace; current: boolean; onSelect: () => void }) {
  return (
    <Tooltip value={props.workspace.name} placement="right">
      <button
        type="button"
        aria-label={props.workspace.name}
        aria-current={props.current ? "true" : undefined}
        class="group relative flex size-10 shrink-0 items-center justify-center rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-v2-text-text-base"
        onClick={() => props.onSelect()}
      >
        <span
          aria-hidden="true"
          class="absolute -start-3 top-1/2 w-1 -translate-y-1/2 rounded-e-full bg-v2-text-text-base transition-all duration-150"
          classList={{ "h-6": props.current, "h-0 group-hover:h-3": !props.current }}
        />
        <span class="transition-transform duration-150 group-active:scale-95" classList={{ "opacity-70 group-hover:opacity-100": !props.current }}>
          <Mark label={props.workspace.initials} color={props.workspace.color} size={40} radius={props.current ? 12 : 20} />
        </span>
        <Show when={props.workspace.phase === "starting" || props.workspace.phase === "failed"}>
          <span class="absolute -bottom-0.5 -end-0.5 flex size-4 items-center justify-center rounded-full bg-v2-background-bg-deep">
            <Show when={props.workspace.phase === "starting"} fallback={<span class="size-2 rounded-full bg-v2-state-fg-danger" />}>
              <Loader class="size-3" />
            </Show>
          </span>
        </Show>
      </button>
    </Tooltip>
  )
}

function WorkspacePicker(props: { build: OpenBuild; onClose: () => void }) {
  const [loading, setLoading] = createSignal(false)
  const reload = async () => {
    setLoading(true)
    try {
      await props.build.bridge.refreshWorkspaces()
    } catch (cause) {
      props.build.bridge.fail(cause)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("workspace.choose")} />
      </DialogHeader>
      <DialogBody class="px-4">
        <div class="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
          <For each={props.build.workspaces()}>
            {(workspace) => {
              const current = () => props.build.current()?.tenant === workspace.tenant
              return (
                <button
                  type="button"
                  aria-current={current() ? "true" : undefined}
                  class="flex items-center gap-3 rounded-[8px] p-2 text-start text-[14px] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover"
                  onClick={() => {
                    props.onClose()
                    if (!current()) props.build.select(workspace.tenant)
                  }}
                >
                  <Mark label={workspace.initials} color={workspace.color} size={28} radius={8} />
                  <span class="min-w-0 flex-1 break-words">{workspace.name}</span>
                  <Show when={current()}><Icon name="check" /></Show>
                </button>
              )
            }}
          </For>
        </div>
        <Show when={props.build.workspaces().length === 1}>
          <p class="mt-3 text-[13px] leading-[1.5] text-v2-text-text-muted">{t("workspace.only")}</p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <Button variant={loading() ? "loading" : "ghost"} disabled={loading()} onClick={() => void reload()}>
          {t("apps.reload")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

function ChatsPanel(props: { build: OpenBuild }) {
  const layout = useLayout()
  const build = () => props.build
  const dialog = useDialog()
  const choose = () => {
    void dialog.show(() => <WorkspacePicker build={build()} onClose={() => dialog.close()} />).catch(build().bridge.fail)
  }
  createEffect(() => {
    const state = build().bridge.state()
    if (!state?.running || state.busy || !state.workspaces.length || !sessionStorage.getItem(WORKSPACE_PICKER_KEY)) return
    sessionStorage.removeItem(WORKSPACE_PICKER_KEY)
    choose()
  })
  const canStart = () => build().apps()?.build.canStart ?? true
  const home = () => layout.route().type === "home"

  return (
    <div data-slot="openbuild-chats" class="flex min-h-0 flex-col pe-1 pb-3" style={{ width: `${PANEL_WIDTH}px` }}>
      <div class="flex h-10 shrink-0 items-center gap-1 ps-2">
        <button
          type="button"
          aria-haspopup="dialog"
          title={t("workspace.choose")}
          class="flex min-w-0 flex-1 items-center gap-1 rounded-[6px] py-1 text-[15px] font-semibold text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover"
          onClick={choose}
        >
          <span class="truncate">{build().current()?.name}</span>
          <Icon name="chevron-down" class="shrink-0 text-v2-icon-icon-muted" />
        </button>
        <Menu gutter={4} modal={false} placement="bottom-end">
          <Menu.Trigger as={IconButton} variant="ghost-muted" size="small" icon={<Icon name="outline-dots" />} aria-label={t("apps.menu")} />
          <Menu.Portal>
            <Menu.Content>
              <Menu.Item
                disabled={!build().ready()}
                onSelect={() => {
                  const ws = build().current()
                  if (ws) void build().bridge.openFolder(ws.tenant).catch(build().bridge.fail)
                }}
              >
                {t("workspace.folder")}
              </Menu.Item>
              <Menu.Item onSelect={build().refresh}>{t("apps.reload")}</Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu>
      </div>
      <div class="flex shrink-0 flex-col gap-0.5 px-1 pt-1">
        <Row
          icon={<Icon name="new-session" class="text-v2-icon-icon-muted" />}
          label={t("chats.new")}
          selected={layout.route().type === "draft"}
          disabled={!build().ready() || !canStart()}
          onClick={() => void build().begin()}
        />
        <Row
          icon={<Icon name="workspace" class="text-v2-icon-icon-muted" />}
          label={t("apps.overview")}
          selected={home()}
          onClick={build().home}
          end={
            <Show when={build().waiting().length}>
              {(count) => (
                <Tooltip value={t("parts.waiting.count", { count: count() })} placement="right">
                  <span
                    aria-label={t("parts.waiting.count", { count: count() })}
                    class="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-v2-background-bg-layer-03 px-1.5 text-[11px] font-medium leading-none tabular-nums text-v2-text-text-base"
                  >
                    {count()}
                  </span>
                </Tooltip>
              )}
            </Show>
          }
        />
      </div>
      <div class="mt-3 min-h-0 flex-1 overflow-y-auto px-1">
        <Switch>
          <Match when={!build().current() || build().current()?.phase === "failed"}>
            <WorkspaceProblem build={build()} />
          </Match>
          <Match when={!build().chats()}>
            <div class="flex flex-col gap-1.5 px-2 py-1" aria-busy="true">
              <For each={["w-40", "w-32", "w-36"]}>{(width) => <span class={`my-2.5 h-3 animate-pulse rounded bg-v2-background-bg-layer-02 ${width}`} />}</For>
            </div>
          </Match>
          <Match when={true}>
            <Show when={!canStart()}>
              <p class="mx-1 mb-3 rounded-[8px] bg-v2-background-bg-layer-01 px-3 py-2.5 text-[12px] leading-[1.5] text-v2-text-text-muted">
                {buildRefusal(build().apps()?.build.reason ?? null)}
              </p>
            </Show>
            <nav aria-label={t("chats.list")}>
              <ul class="flex flex-col gap-0.5">
                <Key each={build().chats()?.chats} by="id" fallback={<li class="px-2 py-2 text-[13px] leading-[1.5] text-v2-text-text-faint">{t("chats.empty")}</li>}>
                  {(chat) => <ChatRow chat={chat()} build={build()} />}
                </Key>
              </ul>
            </nav>
            <Show when={build().chats()?.more}>
              <Button class="mt-1 w-full" size="small" variant="ghost-muted" onClick={build().olderChats}>
                {t("chats.older")}
              </Button>
            </Show>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

function WorkspaceProblem(props: { build: OpenBuild }) {
  const ws = () => props.build.current()
  return (
    <div class="flex flex-col items-start gap-2 px-2 py-3 text-[13px] leading-[1.5] text-v2-text-text-muted">
      <span>{t("workspace.failed", { workspace: ws()?.name ?? "" })}</span>
      <Show when={ws()?.error}>{(error) => <span class="text-[12px] text-v2-text-text-faint">{error()}</span>}</Show>
      <Button
        size="small"
        variant="ghost"
        onClick={() => {
          const tenant = ws()?.tenant
          if (tenant) void props.build.bridge.connect(tenant)
        }}
      >
        {t("workspace.retry")}
      </Button>
    </div>
  )
}

/** A chat by its name, and below it what it changed so far. */
function ChatRow(props: { chat: SessionInfo; build: OpenBuild }) {
  const layout = useLayout()
  const data = () => props.build.server()?.data.session
  const selected = () => {
    const route = layout.route()
    return route.type === "session" && route.sessionId === props.chat.id
  }
  const running = () => data()?.status(props.chat.id) === "running"
  const waits = () =>
    props.build.current()?.asking?.chat === props.chat.id || !!data()?.form.list(props.chat.id)?.length || !!data()?.permission.list(props.chat.id)?.length
  const changed = () =>
    props.build
      .workOfChat({ id: props.chat.id, directory: props.chat.location.directory })
      ?.parts.map((part) => part.name)
      .join(", ")

  return (
    <li>
      <button
        type="button"
        aria-current={selected() ? "page" : undefined}
        data-selected={selected() ? "" : undefined}
        class="flex min-h-9 w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-start outline-none transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:ring-2 focus-visible:ring-v2-border-border-focus data-[selected]:bg-v2-background-bg-base data-[selected]:shadow-[var(--v2-elevation-raised)]"
        onClick={() => props.build.openChat(props.chat)}
      >
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[13px] leading-[1.4] text-v2-text-text-base">{props.build.chatTitle(props.chat)}</span>
          <Show when={waits()} fallback={<Show when={changed()}>{(names) => <span class="block truncate text-[12px] leading-[1.4] text-v2-text-text-faint">{names()}</span>}</Show>}>
            <span class="block truncate text-[12px] font-medium leading-[1.4] text-v2-state-fg-warning">{t("chats.waits")}</span>
          </Show>
        </span>
        <Show when={running() && !waits()}>
          <Loader class="size-3.5 shrink-0 text-v2-icon-icon-muted" />
        </Show>
      </button>
    </li>
  )
}

function Row(props: { icon: JSX.Element; label: string; selected?: boolean; disabled?: boolean; end?: JSX.Element; onClick: () => void }) {
  return (
    <button
      type="button"
      data-selected={props.selected ? "" : undefined}
      disabled={props.disabled}
      class="flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2 text-start text-[13px] text-v2-text-text-base outline-none transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:ring-2 focus-visible:ring-v2-border-border-focus disabled:opacity-60 data-[selected]:bg-v2-background-bg-base data-[selected]:shadow-[var(--v2-elevation-raised)]"
      onClick={() => props.onClick()}
    >
      {props.icon}
      <span class="min-w-0 flex-1 truncate">{props.label}</span>
      {props.end}
    </button>
  )
}
