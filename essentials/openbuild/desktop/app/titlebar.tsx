import { createEffect, createMemo, onCleanup, Show } from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import { Button } from "@opencode/ui/button"
import { Tooltip } from "@opencode/ui/tooltip"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettingsCommand } from "@/settings/command"
import { createNavigationSwitch } from "@/shell/tabs/navigation-switch"
import { useTabs } from "@/shell/tabs/tabs"
import { createRouteTabSync } from "@/shell/titlebar/route-sync"
import { readSessionTabsRemovedDetail, SESSION_TABS_REMOVED_EVENT } from "@/shell/titlebar/session-events"
import { useOpenBuild } from "./context"
import { appStatus, StatusBadge } from "./look"
import { PANEL_WIDTH, RAIL_WIDTH } from "./sidebar"
import { t } from "./text"

const HEIGHT = 40
const WINDOWS_CONTROLS = 138

/**
 * OpenBuild's titlebar: the window's drag area with the app being built and where it is previewed and published.
 * It keeps the tab state in step with the route, as OpenCode's titlebar does.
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
              <StatusBadge status={appStatus(current().app)} />
            </>
          )}
        </Show>
      </div>
      <Show when={entry()?.app}>
        {(app) => (
          <Tooltip value={t("manage.title")} placement="bottom">
            <Button
              size="small"
              variant="neutral"
              icon="square-arrow-top-right"
              onClick={() => build?.manage(app().slug)}
            >
              {t("manage.action")}
            </Button>
          </Tooltip>
        )}
      </Show>
    </header>
  )
}
