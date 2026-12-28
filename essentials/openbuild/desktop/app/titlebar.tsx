import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Select } from "@opencode/ui/select"
import { Tooltip } from "@opencode/ui/tooltip"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettingsCommand } from "@/settings/command"
import { createNavigationSwitch } from "@/shell/tabs/navigation-switch"
import { useTabs } from "@/shell/tabs/tabs"
import { createRouteTabSync } from "@/shell/titlebar/route-sync"
import { readSessionTabsRemovedDetail, SESSION_TABS_REMOVED_EVENT } from "@/shell/titlebar/session-events"
import { useOpenBuild, type OpenBuild } from "./context"
import { entryStatus } from "./entries"
import { StatusBadge } from "./look"
import { PANEL_WIDTH, RAIL_WIDTH } from "./sidebar"
import { manageSiteLabel, t } from "./text"
import type { TrialPart, TrialPerson } from "./trial"

const HEIGHT = 40
const WINDOWS_CONTROLS = 138

/**
 * OpenBuild's titlebar: the window's drag area with the app or website being built
 * and where it is previewed, published or made live.
 */
export function OpenBuildTitlebar() {
  const platform = usePlatform()
  const build = useOpenBuild()
  const tabs = useTabs()
  const dialog = useDialog()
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
      <Show when={build && entry()?.bundle}>
        {(bundle) => <BundleActions build={build!} id={bundle().id} />}
      </Show>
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
      <Show when={entry()?.site && build}>
        {(siteBuild) => {
          const site = () => entry()!.site!
          const previewOn = () => siteBuild().sitePreviewOpen()
          return (
            <>
              <Tooltip value={t("site.preview.title")} placement="bottom">
                <Button
                  size="small"
                  variant={previewOn() ? "neutral" : "ghost"}
                  onClick={() => siteBuild().toggleSitePreview()}
                >
                  {t("site.preview")}
                </Button>
              </Tooltip>
              <Tooltip value={site().managePath.startsWith("/apps/openwebsite/") ? t("site.openWebsite.title") : manageSiteLabel(site())} placement="bottom">
                <Button
                  size="small"
                  variant="ghost"
                  icon="square-arrow-top-right"
                  onClick={() => void siteBuild().manage(site().slug, site().managePath)}
                >
                  {manageSiteLabel(site())}
                </Button>
              </Tooltip>
              <Tooltip value={t("site.goLive.title")} placement="bottom">
                <Button
                  size="small"
                  variant="neutral"
                  onClick={() =>
                    dialog.show(() => (
                      <GoLiveDialog
                        build={siteBuild()}
                        slug={site().slug}
                        name={site().name}
                        onClose={() => dialog.close()}
                      />
                    ))
                  }
                >
                  {t("site.goLive")}
                </Button>
              </Tooltip>
            </>
          )
        }}
      </Show>
    </header>
  )
}

/** Which part of the bundle the person sees as whom, and the one place where all of it is published. */
function BundleActions(props: { build: OpenBuild; id: string }) {
  const trial = () => props.build.trial
  const shown = () => props.build.bundleShown()

  return (
    <>
      <Show when={shown() && trial().state() === "open"}>
        <Show when={trial().parts().length > 1}>
          <Select<TrialPart>
            appearance="small"
            surface="invisible"
            class="!w-fit max-w-[180px]"
            aria-label={t("bundle.view.part")}
            options={trial().parts()}
            current={trial().part()}
            value={(part) => part.slug}
            label={(part) => part.name}
            onSelect={(part) => part && trial().pickPart(part.slug)}
          />
        </Show>
        <Show when={(trial().part()?.people.length ?? 0) > 1}>
          <Select<TrialPerson>
            appearance="small"
            surface="invisible"
            class="!w-fit max-w-[180px]"
            aria-label={t("bundle.view.as")}
            options={trial().part()?.people ?? []}
            current={trial().person()}
            value={(who) => who}
            label={(who) => t(`bundle.person.${who}`)}
            onSelect={(who) => who && trial().pickPerson(who)}
          />
        </Show>
        <Tooltip value={t("bundle.view.again")} placement="bottom">
          <IconButton
            variant="ghost-muted"
            size="small"
            icon={<Icon name="outline-reset" />}
            aria-label={t("bundle.view.again")}
            disabled={trial().busy()}
            onClick={() => void trial().start()}
          />
        </Tooltip>
      </Show>
      <Tooltip value={t("bundle.view.title")} placement="bottom">
        <Button size="small" variant={shown() ? "neutral" : "ghost"} aria-pressed={shown()} onClick={() => props.build.toggleSitePreview()}>
          {t("site.preview")}
        </Button>
      </Tooltip>
      <Tooltip value={t("bundle.publish.title")} placement="bottom">
        <Button size="small" variant="neutral" icon="square-arrow-top-right" onClick={() => void props.build.manageBundle(props.id)}>
          {t("bundle.publish")}
        </Button>
      </Tooltip>
    </>
  )
}

function checklistLabel(item: string): string {
  if (item === "readyBuild") return t("site.checklist.readyBuild")
  if (item === "previewShared") return t("site.checklist.previewShared")
  if (item === "ownDomain") return t("site.checklist.ownDomain")
  if (item === "legalPages") return t("site.checklist.legalPages")
  if (item === "appContracts") return t("site.checklist.appContracts")
  return item
}

export function GoLiveDialog(props: {
  build: OpenBuild
  slug: string
  name: string
  /** A chosen ready build. Absent publishes the newest ready build. */
  deploymentId?: string
  onClose: () => void
}) {
  const [busy, setBusy] = createSignal(false)
  const [legal, setLegal] = createSignal(false)
  const [contracts, setContracts] = createSignal(false)
  const [doneUrl, setDoneUrl] = createSignal<string | null>(null)
  const [withoutDomain, setWithoutDomain] = createSignal(false)
  const [detail] = createResource(
    () => props.slug,
    (slug) => props.build.siteDetail(slug),
  )

  const confirm = async () => {
    setBusy(true)
    try {
      const result = await props.build.goLive(props.slug, {
        ...(props.deploymentId ? { deploymentId: props.deploymentId } : {}),
        legalPagesConfirmed: legal(),
        appContractsConfirmed: contracts(),
      })
      if (!result) return
      setDoneUrl(result.liveUrl)
      setWithoutDomain(result.withoutOwnDomain)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={
            doneUrl() !== null
              ? t("site.goLive.done", { name: props.name })
              : props.deploymentId
                ? t("site.goLive.chosen.ask", { name: props.name })
                : t("site.goLive.ask", { name: props.name })
          }
        />
      </DialogHeader>
      <DialogBody class="px-4">
        <Show
          when={doneUrl() !== null}
          fallback={
            <div class="flex flex-col gap-3 text-[13px] leading-[1.5] text-v2-text-text-base">
              <p>{props.deploymentId ? t("site.goLive.chosen.hint") : t("site.goLive.hint")}</p>
              <Show when={detail()?.checklist}>
                {(list) => (
                  <ul class="flex flex-col gap-1.5">
                    <For each={list()}>
                      {(row) => (
                        <li class="flex items-start gap-2">
                          <span classList={{ "text-v2-state-fg-success": row.done, "text-v2-text-text-faint": !row.done }}>
                            {row.done ? "✓" : "·"}
                          </span>
                          <span>{checklistLabel(row.item)}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                )}
              </Show>
              <label class="flex items-start gap-2">
                <input type="checkbox" class="mt-1" checked={legal()} onChange={(e) => setLegal(e.currentTarget.checked)} />
                <span>{t("site.goLive.confirmLegal")}</span>
              </label>
              <label class="flex items-start gap-2">
                <input type="checkbox" class="mt-1" checked={contracts()} onChange={(e) => setContracts(e.currentTarget.checked)} />
                <span>{t("site.goLive.confirmContracts")}</span>
              </label>
            </div>
          }
        >
          <div class="flex flex-col gap-2 text-[13px] leading-[1.5] text-v2-text-text-base">
            <Show when={doneUrl()}>{(url) => <p class="break-all">{url()}</p>}</Show>
            <Show when={withoutDomain()}>
              <p class="text-v2-text-text-muted">{t("site.goLive.withoutDomain")}</p>
            </Show>
          </div>
        </Show>
      </DialogBody>
      <DialogFooter>
        <Show
          when={doneUrl() !== null}
          fallback={
            <>
              <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
                {t("site.goLive.cancel")}
              </Button>
              <Button variant="contrast" disabled={busy() || detail.loading} onClick={() => void confirm()}>
                {t("site.goLive.confirm")}
              </Button>
            </>
          }
        >
          <Button variant="ghost" onClick={props.onClose}>
            {t("site.goLive.close")}
          </Button>
          <Button
            variant="neutral"
            onClick={() => {
              props.onClose()
              void props.build.manage(props.slug, detail()?.managePath)
            }}
          >
            {detail() ? manageSiteLabel(detail()!) : t("app.delete.open")}
          </Button>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}
