import { createEffect, createSignal, For, Match, Show, Switch, type JSX } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useDialog, useDialogLayer } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Menu } from "@opencode/ui/menu"
import { TextInput } from "@opencode/ui/text-input"
import { Textarea } from "@opencode/ui/textarea"
import { Tooltip } from "@opencode/ui/tooltip"
import { WORKSPACE_PICKER_KEY, type BridgeWorkspace } from "@opencode/gui-plugins/openbase/store"
import { useSettingsDialog } from "@/settings/command"
import { useLayout } from "@/shell/state/layout"
import { useOpenBuild, type AppEntry, type OpenBuild } from "./context"
import { PartsDialog, SeparateDialog } from "./bundle-dialogs"
import { entryStatus } from "./entries"
import { AppMark, Mark, StatusBadge } from "./look"
import { buildRefusal, deleteRefusal, manageSiteLabel, t } from "./text"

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

function AppsPanel(props: { build: OpenBuild }) {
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
  // An older portal omits the flag; existing websites then mean OpenWebsite is installed.
  const sitesAvailable = () => {
    const listing = build().apps()
    if (!listing) return false
    return listing.sitesAvailable === true || (listing.sitesAvailable === undefined && listing.sites.length > 0)
  }
  const home = () => layout.route().type === "home"
  const askWebsite = () => {
    if (sitesAvailable()) void dialog.show(() => <NewSiteDialog build={build()} onClose={() => dialog.close()} />)
    else void dialog.show(() => <OpenWebsiteDialog build={build()} onClose={() => dialog.close()} onInstalled={() => dialog.show(() => <NewSiteDialog build={build()} onClose={() => dialog.close()} />)} />)
  }

  return (
    <div data-slot="openbuild-apps" class="flex min-h-0 flex-col pe-1 pb-3" style={{ width: `${PANEL_WIDTH}px` }}>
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
        <Show
          when={!build().together()}
          fallback={
            <Tooltip value={t("apps.add.any")} placement="bottom">
              <IconButton
                variant="ghost-muted"
                size="small"
                icon={<Icon name="plus" />}
                aria-label={t("apps.add.any")}
                disabled={!build().ready() || !canStart()}
                onClick={() => void build().newApp()}
              />
            </Tooltip>
          }
        >
          <Menu gutter={4} modal={false} placement="bottom-end">
            <Menu.Trigger
              as={IconButton}
              variant="ghost-muted"
              size="small"
              icon={<Icon name="plus" />}
              aria-label={t("apps.add")}
              disabled={!build().ready()}
            />
            <Menu.Portal>
              <Menu.Content>
                <Menu.Item disabled={!canStart()} onSelect={() => void build().newApp()}>
                  <span class="flex items-center gap-2">
                    <Icon name="workspace" class="text-v2-icon-icon-muted" />
                    {t("apps.add.app")}
                  </span>
                </Menu.Item>
                <Menu.Item disabled={!canStart()} onSelect={askWebsite}>
                  <span class="flex items-center gap-2">
                    <Icon name="outline-globe" class="text-v2-icon-icon-muted" />
                    {t("apps.add.site")}
                  </span>
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu>
        </Show>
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
            <Show when={build().entries().building.length + build().entries().published.length > 0} fallback={<p class="px-2 py-2 text-[13px] leading-[1.5] text-v2-text-text-faint">{t(build().together() ? "apps.empty.any" : "apps.empty")}</p>}>
              <Section title={t("apps.section.building")} entries={build().entries().building} build={build()} badges />
              <Section title={t("apps.section.published")} entries={build().entries().published} build={build()} />
            </Show>
            <Show when={!build().together()}>
              <Section
                title={t("apps.section.websites")}
                entries={build().entries().sites}
                build={build()}
                badges
                empty={t("apps.section.websites.empty")}
                onAdd={build().ready() ? askWebsite : undefined}
                addLabel={t("apps.section.websites.add")}
              />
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

function Section(props: { title: string; entries: AppEntry[]; build: OpenBuild; badges?: boolean; empty?: string; onAdd?: () => void; addLabel?: string }) {
  const [hot, setHot] = createSignal(false)
  return (
    <Show when={props.entries.length > 0 || props.onAdd || props.empty}>
      <section class="mb-4">
        <div
          class="flex items-center gap-0.5 px-1 pb-1"
          onMouseEnter={() => setHot(true)}
          onMouseLeave={() => setHot(false)}
          onFocusIn={() => setHot(true)}
          onFocusOut={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHot(false)
          }}
        >
          <h3 class="min-w-0 flex-1 px-1 text-[11px] font-medium uppercase tracking-[0.06em] text-v2-text-text-faint">{props.title}</h3>
          <Show when={props.onAdd && props.addLabel}>
            {(label) => (
              <Tooltip value={label()} placement="top">
                <IconButton
                  variant="ghost-muted"
                  size="small"
                  icon={<Icon name="plus" />}
                  aria-label={label()}
                  class="transition-opacity"
                  classList={{ "opacity-0": !hot(), "opacity-100": hot() }}
                  onClick={props.onAdd}
                />
              </Tooltip>
            )}
          </Show>
        </div>
        <Show
          when={props.entries.length > 0}
          fallback={
            <Show when={props.empty}>
              {(empty) => <p class="px-2 py-1 text-[12.5px] leading-[1.5] text-v2-text-text-faint">{empty()}</p>}
            </Show>
          }
        >
          <ul class="flex flex-col gap-0.5">
            <For each={props.entries}>{(entry) => <AppRow entry={entry} build={props.build} badge={props.badges} />}</For>
          </ul>
        </Show>
      </section>
    </Show>
  )
}

function NewSiteDialog(props: { build: OpenBuild; onClose: () => void }) {
  const [name, setName] = createSignal("")
  const [briefing, setBriefing] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const canCreate = () => name().trim().length > 0 && !busy()

  const create = async () => {
    if (!canCreate()) return
    setBusy(true)
    setError(undefined)
    try {
      await props.build.newSite({ name: name().trim(), briefing: briefing().trim() || undefined })
      props.onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("site.new.failed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("site.new.title")} />
      </DialogHeader>
      <DialogBody class="px-4">
        <div class="flex flex-col gap-3">
          <label class="flex flex-col gap-1.5">
            <span class="text-[12px] font-medium text-v2-text-text-muted">{t("site.new.name")}</span>
            <TextInput appearance="large" class="w-full" value={name()} disabled={busy()} autofocus maxlength={120} onInput={(event) => setName(event.currentTarget.value)} />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-[12px] font-medium text-v2-text-text-muted">{t("site.new.briefing")}</span>
            <Textarea class="min-h-[88px] w-full" value={briefing()} disabled={busy()} maxlength={8000} placeholder={t("site.new.briefing.placeholder")} onInput={(event) => setBriefing(event.currentTarget.value)} />
          </label>
          <Show when={error()}>{(message) => <p class="text-[13px] leading-[1.5] text-v2-state-fg-danger">{message()}</p>}</Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
          {t("site.new.cancel")}
        </Button>
        <Button variant="neutral" disabled={!canCreate()} onClick={() => void create()}>
          {t("site.new.create")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

function OpenWebsiteDialog(props: { build: OpenBuild; onClose: () => void; onInstalled: () => void }) {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const admin = () => props.build.apps()?.canInstallApps === true

  const install = async () => {
    if (busy()) return
    setBusy(true)
    setError(undefined)
    try {
      await props.build.installOpenWebsite()
      props.onClose()
      props.onInstalled()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("site.openWebsite.installFailed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("site.openWebsite.needed")} />
      </DialogHeader>
      <DialogBody class="px-4">
        <p class="text-[13px] leading-[1.5] text-v2-text-text-base">{t("site.openWebsite.neededText")}</p>
        <Show when={!admin()}>
          <p class="mt-2 text-[13px] leading-[1.5] text-v2-text-text-muted">{t("site.openWebsite.askAdmin")}</p>
        </Show>
        <Show when={admin()}>
          <p class="mt-2 text-[13px] leading-[1.5] text-v2-text-text-muted">{t("site.openWebsite.addAsk")}</p>
        </Show>
        <Show when={error()}>{(message) => <p class="mt-2 text-[13px] leading-[1.5] text-v2-state-fg-danger">{message()}</p>}</Show>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
          {t("site.new.cancel")}
        </Button>
        <Show when={admin()}>
          <Button variant="neutral" disabled={busy()} onClick={() => void install()}>
            {t("site.openWebsite.add")}
          </Button>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}

function RenameDialog(props: { name: string; title: string; hint: string; save: (name: string) => Promise<void> }) {
  const dialog = useDialog()
  const layer = useDialogLayer()
  const close = () => dialog.close(layer?.id)
  const [name, setName] = createSignal(props.name)
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const valid = () => {
    const value = name().trim()
    return value !== props.name && value.length <= 80 && /[\p{L}\p{N}\p{S}]/u.test(value) && !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value)
  }
  const submit = async () => {
    if (busy() || !valid()) return
    setBusy(true)
    setFailed(false)
    try {
      await props.save(name().trim())
      close()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog fit>
      <DialogHeader hideClose>
        <DialogTitleGroup title={props.title} />
      </DialogHeader>
      <form
        class="contents"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <DialogBody class="gap-3 px-4">
          <TextInput
            appearance="large"
            class="!w-full self-stretch"
            aria-label={props.title}
            value={name()}
            maxlength={80}
            disabled={busy()}
            autofocus
            autocomplete="off"
            onFocus={(event) => event.currentTarget.select()}
            onInput={(event) => {
              setName(event.currentTarget.value)
              setFailed(false)
            }}
          />
          <p class="text-[13px] text-v2-text-text-muted">{props.hint}</p>
          <Show when={failed()}>
            <p role="alert" class="text-[13px] text-v2-state-fg-danger">{t("app.rename.failed")}</p>
          </Show>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy()} onClick={close}>
            {t("app.rename.cancel")}
          </Button>
          <Button type="submit" variant={busy() ? "loading" : "contrast"} disabled={busy() || !valid()}>
            {t("app.rename.save")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

type RowActions = { onRename: () => void; onDelete: () => void; onParts: () => void; onSeparate: () => void }

function AppActions(props: { entry: AppEntry; build: OpenBuild } & RowActions) {
  return (
    <>
      <Show when={props.entry.bundle}>
        {(bundle) => (
          <>
            <Menu.Item onSelect={props.onParts}>{t("bundle.parts")}</Menu.Item>
            <Menu.Item onSelect={() => void props.build.manageBundle(bundle().id)}>{t("bundle.publish")}</Menu.Item>
            <Menu.Item onSelect={props.onRename}>{t("app.rename")}</Menu.Item>
          </>
        )}
      </Show>
      <Show when={props.entry.app}>
        {(app) => <Menu.Item onSelect={() => void props.build.manage(app().slug)}>{t("manage.action")}</Menu.Item>}
      </Show>
      <Show when={props.entry.app?.canRename}>
        <Menu.Item onSelect={props.onRename}>{t("app.rename")}</Menu.Item>
      </Show>
      <Show when={props.entry.site}>
        {(site) => (
          <Menu.Item onSelect={() => void props.build.manage(site().slug, site().managePath)}>{manageSiteLabel(site())}</Menu.Item>
        )}
      </Show>
      <Show when={props.build.together() && (props.entry.app || props.entry.site)}>
        <Menu.Item onSelect={props.onParts}>{t("bundle.combine")}</Menu.Item>
      </Show>
      <Show when={props.entry.directory}>
        {(directory) => <Menu.Item onSelect={() => props.build.reveal(directory())}>{t("app.reveal")}</Menu.Item>}
      </Show>
      <Show when={props.entry.bundle}>
        <Menu.Item onSelect={props.onSeparate}>{t("bundle.split")}</Menu.Item>
      </Show>
      <Show when={!props.entry.site && !props.entry.bundle}>
        <Menu.Item class="text-v2-state-fg-danger" onSelect={props.onDelete}>
          {t("app.delete")}
        </Menu.Item>
      </Show>
    </>
  )
}

/** The same grace as `DELETE_GRACE_DAYS` in `packages/services`. This app cannot import it. */
const DELETE_GRACE_DAYS = 30

function deleteWarning(entry: AppEntry): string[] {
  if (!entry.app) return [t("app.delete.draft.local"), t("app.delete.draft.workspace"), t("app.delete.draft.undo")]
  const lines = [t("app.delete.app.workspace", { name: entry.name })]
  if (entry.directory) lines.push(t("app.delete.app.local"))
  lines.push(
    t("app.delete.app.undo", { days: DELETE_GRACE_DAYS }),
    t("app.delete.app.after"),
    t("app.delete.app.admin"),
  )
  return lines
}

function DeleteDialog(props: { entry: AppEntry; build: OpenBuild; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false)
  const [reason, setReason] = createSignal<string | undefined>()
  const refused = () => reason() !== undefined

  const confirm = async () => {
    setBusy(true)
    try {
      const result = await props.build.remove(props.entry)
      if (result.removed) props.onClose()
      else setReason(result.reason ?? "blocked")
    } catch (cause) {
      props.build.bridge.fail(cause)
      props.onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={refused() ? t("app.delete.kept", { name: props.entry.name }) : t("app.delete.title", { name: props.entry.name })}
        />
      </DialogHeader>
      <DialogBody class="px-4">
        <Show
          when={refused()}
          fallback={
            <ul class="flex list-disc flex-col gap-2 ps-4 text-[13px] leading-[1.5] text-v2-text-text-base">
              <For each={deleteWarning(props.entry)}>{(line) => <li>{line}</li>}</For>
            </ul>
          }
        >
          <p class="text-[13px] leading-[1.5] text-v2-text-text-base">{deleteRefusal(reason())}</p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <Show
          when={refused()}
          fallback={
            <>
              <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
                {t("app.delete.cancel")}
              </Button>
              <Button variant="danger" disabled={busy()} onClick={() => void confirm()}>
                {t("app.delete.confirm")}
              </Button>
            </>
          }
        >
          <Button variant="ghost" onClick={props.onClose}>
            {t("app.delete.close")}
          </Button>
          <Show when={props.entry.app}>
            {(app) => (
              <Button
                variant="neutral"
                onClick={() => {
                  props.onClose()
                  void props.build.manage(app().slug)
                }}
              >
                {t("app.delete.open")}
              </Button>
            )}
          </Show>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}

function AppRow(props: { entry: AppEntry; build: OpenBuild; badge?: boolean }) {
  const layout = useLayout()
  const dialog = useDialog()
  const selected = () => props.build.selected()?.key === props.entry.key
  const tenant = () => props.build.current()?.tenant ?? ""
  const chatId = () => {
    const route = layout.route()
    return route.type === "session" ? route.sessionId : undefined
  }
  const askRename = () => {
    const { app, bundle } = props.entry
    const workspace = tenant()
    if (bundle) {
      return dialog.show(() => (
        <RenameDialog
          name={bundle.name}
          title={t("bundle.rename.title")}
          hint={t("bundle.rename.hint")}
          save={(name) => props.build.changeBundle(bundle.id, { name })}
        />
      ))
    }
    if (!app?.canRename || !workspace) return
    return dialog.show(() => (
      <RenameDialog
        name={app.name}
        title={t("app.rename.title")}
        hint={t("app.rename.hint")}
        save={(name) => props.build.rename(workspace, app.slug, name)}
      />
    ))
  }
  const askParts = () => dialog.show(() => <PartsDialog entry={props.entry} build={props.build} onClose={() => dialog.close()} />)
  const askSeparate = () => {
    const bundle = props.entry.bundle
    if (bundle) return dialog.show(() => <SeparateDialog id={bundle.id} name={bundle.name} build={props.build} onClose={() => dialog.close()} />)
  }
  const actions = { onRename: askRename, onParts: askParts, onSeparate: askSeparate }
  const askDelete = () => dialog.show(() => <DeleteDialog entry={props.entry} build={props.build} onClose={() => dialog.close()} />)
  const mark = () =>
    props.build.opening() === props.entry.key ? (
      <Loader class="size-3.5 text-v2-icon-icon-muted" />
    ) : props.badge && (props.entry.app || props.entry.site || props.entry.bundle) ? (
      <span class="group-hover:invisible group-focus-within:invisible">
        <StatusBadge status={entryStatus(props.entry)} />
      </span>
    ) : undefined

  return (
    <li class="group relative">
      <Menu.Context gutter={4}>
        <Menu.Context.Trigger as="div" class="block">
          <Row
            icon={<AppMark tenant={tenant()} app={props.entry.app} name={props.entry.name} size={22} existing={!!(props.entry.bundle || props.entry.site)} />}
            label={props.entry.name}
            selected={selected()}
            disabled={!props.build.ready()}
            onClick={() => void props.build.open(props.entry)}
            end={mark()}
          />
        </Menu.Context.Trigger>
        <Menu.Context.Portal>
          <Menu.Context.Content>
            <AppActions entry={props.entry} build={props.build} {...actions} onDelete={askDelete} />
          </Menu.Context.Content>
        </Menu.Context.Portal>
      </Menu.Context>
      <div class="pointer-events-none absolute end-1 top-1 z-10 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
        <Menu gutter={4} placement="bottom-end">
          <Menu.Trigger
            as={IconButton}
            variant="ghost-muted"
            size="small"
            icon={<Icon name="outline-dots" />}
            aria-label={t("app.menu")}
          />
          <Menu.Portal>
            <Menu.Content>
              <AppActions entry={props.entry} build={props.build} {...actions} onDelete={askDelete} />
            </Menu.Content>
          </Menu.Portal>
        </Menu>
      </div>
      <Show when={selected() && props.entry.folders.length > 0}>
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
              onClick={() => void props.build.open(props.entry, "new")}
            >
              <Icon name="plus-small" />
              <span>{t("chats.new")}</span>
            </button>
          </li>
        </ul>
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
