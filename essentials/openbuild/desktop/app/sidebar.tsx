import { For, Match, Show, Switch, type JSX } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Menu } from "@opencode/ui/menu"
import { Tooltip } from "@opencode/ui/tooltip"
import type { BridgeWorkspace } from "@opencode/gui-plugins/openbase/store"
import { useSettingsDialog } from "@/settings/command"
import { useLayout } from "@/shell/state/layout"
import { useOpenBuild, type AppEntry, type OpenBuild } from "./context"
import { AppMark, appStatus, Mark, StatusBadge } from "./look"
import { buildRefusal, t } from "./text"

export const RAIL_WIDTH = 64
export const PANEL_WIDTH = 256

/** The workspaces as every OpenBase.one program shows them, and the apps of the current one with their chats. */
export function OpenBuildSidebar() {
  const build = useOpenBuild()

  return (
    <Show when={build}>
      {(b) => (
        <aside data-slot="openbuild-sidebar" class="relative z-10 flex h-full min-h-0 shrink-0" style={{ width: `${RAIL_WIDTH + PANEL_WIDTH}px` }}>
          <WorkspaceRail build={b()} />
          <AppsPanel build={b()} />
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
      <div class="flex min-h-0 flex-col items-center gap-2 py-1">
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
            class="flex size-10 items-center justify-center rounded-[12px] border border-dashed border-v2-border-border-base text-v2-icon-icon-muted transition-colors hover:border-v2-border-border-strong hover:text-v2-icon-icon-base disabled:opacity-60"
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
        class="group relative flex size-10 items-center justify-center rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-v2-text-text-base"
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

function AppsPanel(props: { build: OpenBuild }) {
  const layout = useLayout()
  const build = () => props.build
  const canStart = () => build().apps()?.build.canStart ?? true
  const home = () => layout.route().type === "home"

  return (
    <div data-slot="openbuild-apps" class="flex min-h-0 flex-col pe-1 pb-3" style={{ width: `${PANEL_WIDTH}px` }}>
      <div class="flex h-10 shrink-0 items-center gap-1 ps-2">
        <h2 class="min-w-0 flex-1 truncate text-[15px] font-semibold text-v2-text-text-base">{build().current()?.name}</h2>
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
        <Button
          variant="neutral"
          icon="plus"
          class="mb-2 w-full justify-start"
          disabled={!build().ready() || !canStart()}
          onClick={() => void build().newApp()}
        >
          {t("apps.new")}
        </Button>
        <Row icon={<Icon name="workspace" class="text-v2-icon-icon-muted" />} label={t("apps.overview")} selected={home()} onClick={build().home} />
      </div>
      <div class="mt-3 min-h-0 flex-1 overflow-y-auto px-1">
        <Switch>
          <Match when={!build().current() || build().current()?.phase === "failed"}>
            <WorkspaceProblem build={build()} />
          </Match>
          <Match when={build().appsFailed()}>
            <div class="flex flex-col items-start gap-2 px-2 py-3 text-[13px] text-v2-text-text-muted">
              <span>{t("apps.loadFailed")}</span>
              <Button size="small" variant="ghost" onClick={build().refresh}>
                {t("apps.reload")}
              </Button>
            </div>
          </Match>
          <Match when={!build().apps()}>
            <div class="flex flex-col gap-1.5 px-2 py-1" aria-busy="true">
              <For each={[0, 1, 2]}>
                {() => (
                  <div class="flex h-9 items-center gap-2.5">
                    <span class="size-[22px] animate-pulse rounded-[6px] bg-v2-background-bg-layer-02" />
                    <span class="h-3 w-32 animate-pulse rounded bg-v2-background-bg-layer-02" />
                  </div>
                )}
              </For>
            </div>
          </Match>
          <Match when={true}>
            <Show when={!canStart()}>
              <p class="mx-1 mb-3 rounded-[8px] bg-v2-background-bg-layer-01 px-3 py-2.5 text-[12px] leading-[1.5] text-v2-text-text-muted">
                {buildRefusal(build().apps()?.build.reason ?? null)}
              </p>
            </Show>
            <Show
              when={build().entries().building.length + build().entries().published.length > 0}
              fallback={<p class="px-2 py-2 text-[13px] leading-[1.5] text-v2-text-text-faint">{t("apps.empty")}</p>}
            >
              <Section title={t("apps.section.building")} entries={build().entries().building} build={build()} badges />
              <Section title={t("apps.section.published")} entries={build().entries().published} build={build()} />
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

function Section(props: { title: string; entries: AppEntry[]; build: OpenBuild; badges?: boolean }) {
  return (
    <Show when={props.entries.length > 0}>
      <section class="mb-4">
        <h3 class="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-v2-text-text-faint">{props.title}</h3>
        <ul class="flex flex-col gap-0.5">
          <For each={props.entries}>{(entry) => <AppRow entry={entry} build={props.build} badge={props.badges} />}</For>
        </ul>
      </section>
    </Show>
  )
}

function AppRow(props: { entry: AppEntry; build: OpenBuild; badge?: boolean }) {
  const layout = useLayout()
  const selected = () => props.build.selected()?.key === props.entry.key
  const tenant = () => props.build.current()?.tenant ?? ""
  const chatId = () => {
    const route = layout.route()
    return route.type === "session" ? route.sessionId : undefined
  }

  return (
    <li>
      <Row
        icon={<AppMark tenant={tenant()} app={props.entry.app} name={props.entry.name} size={22} />}
        label={props.entry.name}
        selected={selected()}
        disabled={!props.build.ready()}
        onClick={() => void props.build.open(props.entry)}
        end={
          props.build.opening() === props.entry.key ? (
            <Loader class="size-3.5 text-v2-icon-icon-muted" />
          ) : props.badge && props.entry.app ? (
            <StatusBadge status={appStatus(props.entry.app)} />
          ) : undefined
        }
      />
      <Show when={selected() && props.entry.directory}>
        {(directory) => (
          <ul class="mb-1 ms-[18px] mt-0.5 flex flex-col gap-px border-s border-v2-border-border-muted ps-2">
            <For each={props.build.chats.latest ?? []}>
              {(chat) => (
                <li>
                  <button
                    type="button"
                    data-selected={chatId() === chat.id ? "" : undefined}
                    class="flex h-7 w-full items-center rounded-[6px] px-2 text-start text-[12.5px] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base data-[selected]:bg-v2-overlay-simple-overlay-hover data-[selected]:text-v2-text-text-base"
                    onClick={() => props.build.openChat(chat)}
                  >
                    <span class="truncate">{chat.title?.trim() || t("chats.untitled")}</span>
                  </button>
                </li>
              )}
            </For>
            <li>
              <button
                type="button"
                class="flex h-7 w-full items-center gap-1.5 rounded-[6px] px-2 text-start text-[12.5px] text-v2-text-text-faint hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base"
                onClick={() => props.build.newChat(directory())}
              >
                <Icon name="plus-small" />
                <span>{t("chats.new")}</span>
              </button>
            </li>
          </ul>
        )}
      </Show>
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
