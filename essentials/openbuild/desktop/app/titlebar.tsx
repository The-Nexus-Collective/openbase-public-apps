import { createEffect, createMemo, onCleanup, Show } from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Menu } from "@opencode/ui/menu"
import { Select } from "@opencode/ui/select"
import { Tooltip } from "@opencode/ui/tooltip"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettingsCommand } from "@/settings/command"
import { createNavigationSwitch } from "@/shell/tabs/navigation-switch"
import { useTabs } from "@/shell/tabs/tabs"
import { createRouteTabSync } from "@/shell/titlebar/route-sync"
import { readSessionTabsRemovedDetail, SESSION_TABS_REMOVED_EVENT } from "@/shell/titlebar/session-events"
import { useOpenBuild, type AppEntry, type OpenBuild } from "./context"
import { entryStatus } from "./entries"
import { StatusBadge } from "./look"
import { askPublish } from "./publish-dialog"
import { PANEL_WIDTH, RAIL_WIDTH } from "./sidebar"
import { manageLabel, t } from "./text"
import type { Trial, TrialPart, TrialPerson } from "./trial"

const HEIGHT = 40
const WINDOWS_CONTROLS = 138

/**
 * OpenBuild's titlebar: the window's drag area with the app or website being built
 * and where it is previewed and published.
 */
export function OpenBuildTitlebar() {
  const platform = usePlatform()
  const build = useOpenBuild()
  const tabs = useTabs()
  const route = createRouteTabSync()
  createNavigationSwitch(route.currentTab)
  useSettingsCommand()
  makeEventListener(window, SESSION_TABS_REMOVED_EVENT, (event) => {
    const detail = readSessionTabsRemovedDetail(event)
    if (detail) tabs.removeSessions(detail)
  })

  const mac = () => platform.platform === "desktop" && platform.os === "macos"
  const windows = () => platform.platform === "desktop" && platform.os === "windows"
  const zoom = () => platform.webviewZoom?.() ?? 1

  createEffect(() => {
    if (!mac()) return
    const scale = zoom()
    void platform.setTrafficLightsPosition?.({ x: 16, y: Math.round((HEIGHT / 2) * scale - 7) })
  })
  onCleanup(() => {
    if (mac()) void platform.setTrafficLightsPosition?.({ x: 14, y: 14 })
  })

  const entry = createMemo(() => build?.selected())

  return (
    <header
      data-slot="openbuild-titlebar"
      class="relative z-20 flex shrink-0 items-center gap-3 bg-v2-background-bg-deep pe-3 select-none"
      style={{
        height: `${HEIGHT / zoom()}px`,
        "padding-inline-start": `${RAIL_WIDTH + PANEL_WIDTH}px`,
        "margin-inline-end": windows() ? `calc(100vw - env(titlebar-area-width, calc(100vw - ${WINDOWS_CONTROLS}px)))` : undefined,
      }}
      data-tauri-drag-region
    >
      <div class="flex min-w-0 flex-1 items-center gap-2 ps-3" data-tauri-drag-region>
        <Show when={entry()}>
          {(current) => (
            <>
              <span class="truncate text-[13px] font-medium text-v2-text-text-base">{current().name}</span>
              <StatusBadge status={entryStatus(current())} />
            </>
          )}
        </Show>
      </div>
      <Show when={build && entry()}>
        {(current) => (
          <Show when={current().app || current().site || current().bundle}>
            <EntryActions build={build!} entry={current()} />
          </Show>
        )}
      </Show>
    </header>
  )
}

/** The same for an app, a website and several of them: what the preview shows, publishing, and their page on OpenBase.one. */
function EntryActions(props: { build: OpenBuild; entry: AppEntry }) {
  const dialog = useDialog()
  const shown = () => props.build.previewShown()

  return (
    <>
      <Show when={props.build.tryable() && shown() && props.build.trial.state() === "open"}>
        <TrialChoices trial={props.build.trial} />
      </Show>
      <Tooltip value={t(props.entry.site ? "site.preview.title" : "bundle.view.title")} placement="bottom">
        <Button size="small" variant={shown() ? "neutral" : "ghost"} aria-pressed={shown()} onClick={() => props.build.toggleSitePreview()}>
          {t("site.preview")}
        </Button>
      </Tooltip>
      <Tooltip value={t("publish.title")} placement="bottom">
        <Button size="small" variant="neutral" onClick={() => askPublish(dialog, props.build, props.entry)}>
          {t("publish")}
        </Button>
      </Tooltip>
      <Menu gutter={4} modal={false} placement="bottom-end">
        <Menu.Trigger as={IconButton} variant="ghost-muted" size="small" icon={<Icon name="outline-dots" />} aria-label={t("publish.more")} />
        <Menu.Portal>
          <Menu.Content>
            <Menu.Item onSelect={() => void props.build.manageEntry(props.entry)}>{manageLabel(props.entry)}</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </>
  )
}

/** Which part the person sees as whom. */
function TrialChoices(props: { trial: Trial }) {
  return (
    <>
      <Show when={props.trial.parts().length > 1}>
        <Select<TrialPart>
          appearance="small"
          surface="invisible"
          class="!w-fit max-w-[180px]"
          aria-label={t("bundle.view.part")}
          options={props.trial.parts()}
          current={props.trial.part()}
          value={(part) => part.slug}
          label={(part) => part.name}
          onSelect={(part) => part && props.trial.pickPart(part.slug)}
        />
      </Show>
      <Show when={(props.trial.part()?.people.length ?? 0) > 1}>
        <Select<TrialPerson>
          appearance="small"
          surface="invisible"
          class="!w-fit max-w-[180px]"
          aria-label={t("bundle.view.as")}
          options={props.trial.part()?.people ?? []}
          current={props.trial.person()}
          value={(who) => who}
          label={(who) => t(`bundle.person.${who}`)}
          onSelect={(who) => who && props.trial.pickPerson(who)}
        />
      </Show>
      <Tooltip value={t("bundle.view.again")} placement="bottom">
        <IconButton
          variant="ghost-muted"
          size="small"
          icon={<Icon name="outline-reset" />}
          aria-label={t("bundle.view.again")}
          disabled={props.trial.busy()}
          onClick={() => void props.trial.start()}
        />
      </Tooltip>
    </>
  )
}
