import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { useOpenBuild, type OpenBuild } from "./context"
import { GoLiveDialog } from "./titlebar"
import { t } from "./text"
import type { SiteBuild, SiteDetail } from "@opencode/gui-plugins/openbase/store"

const WIDTH = 280

function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}

function sameCommit(build: string, head: string | null): boolean {
  if (!head || build.length < 7 || head.length < 7) return false
  const left = build.toLowerCase()
  const right = head.toLowerCase()
  return left.startsWith(right) || right.startsWith(left)
}

function when(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
}

function statusLabel(status: string): string {
  if (status === "queued") return t("site.build.queued")
  if (status === "building") return t("site.build.building")
  if (status === "ready") return t("site.build.ready")
  if (status === "failed") return t("site.build.failed")
  return status
}

/** The newest build, a build still running, or the local commit once that commit is built. */
function working(builds: readonly SiteBuild[], build: SiteBuild, head: string | null, index: number): boolean {
  if (build.status === "queued" || build.status === "building") return true
  if (sameCommit(build.commit, head)) return true
  const running = builds.some((row) => row.status === "queued" || row.status === "building")
  return !running && index === 0
}

function RollbackDialog(props: { build: OpenBuild; slug: string; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false)
  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("site.builds.rollback.ask")} />
      </DialogHeader>
      <DialogBody class="px-4">
        <p class="text-[13px] leading-[1.5] text-v2-text-text-base">{t("site.builds.rollback.hint")}</p>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
          {t("site.goLive.cancel")}
        </Button>
        <Button
          variant="contrast"
          disabled={busy()}
          onClick={() => {
            setBusy(true)
            void props.build.rollback(props.slug).finally(() => {
              setBusy(false)
              props.onClose()
            })
          }}
        >
          {t("site.builds.rollback")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

/** The website's builds, on the far right beside the preview. */
export function OpenBuildBuilds() {
  const build = useOpenBuild()
  const dialog = useDialog()
  const [detail, setDetail] = createSignal<SiteDetail>()
  const [head, setHead] = createSignal<string | null>(null)
  const [subjects, setSubjects] = createSignal<Record<string, string>>({})

  const slug = () => build?.selected()?.site?.slug
  const name = () => build?.selected()?.site?.name ?? ""
  let lastError = ""

  const load = () => {
    const current = build
    const id = slug()
    const tenant = current?.current()?.tenant
    if (!current || !id || !tenant) {
      setDetail(undefined)
      setHead(null)
      setSubjects({})
      return
    }
    void current.bridge.siteDetail(tenant, id).then(
      (next) => {
        if (slug() !== id) return
        lastError = ""
        setDetail(next)
        const commits = (next.builds ?? []).map((row) => row.commit).filter((commit) => commit.length >= 7)
        void current.siteSubjects(id, commits).then((nextSubjects) => {
          if (slug() === id) setSubjects(nextSubjects)
        })
      },
      (cause) => {
        if (slug() !== id) return
        const text = cause instanceof Error ? cause.message : String(cause)
        if (text === lastError) return
        lastError = text
        current.bridge.fail(cause)
      },
    )
    void current.siteHead(id).then((commit) => {
      if (slug() === id) setHead(commit)
    })
  }

  createEffect(() => {
    slug()
    load()
  })

  createEffect(() => {
    if (!slug()) return
    const timer = setInterval(load, 8_000)
    onCleanup(() => clearInterval(timer))
  })

  return (
    <Show when={build && slug()}>
      <aside
        data-slot="openbuild-builds"
        class="flex h-full min-h-0 shrink-0 flex-col border-l border-v2-border-border-base bg-v2-background-bg-deep"
        style={{ width: `${WIDTH}px` }}
      >
        <div class="flex items-center justify-between gap-2 px-3 py-2">
          <span class="text-[13px] font-medium text-v2-text-text-base">{t("site.builds")}</span>
          <Show when={detail()?.published}>
            <Button
              size="small"
              variant="ghost"
              onClick={() =>
                dialog.show(() => <RollbackDialog build={build!} slug={slug()!} onClose={() => dialog.close()} />)
              }
            >
              {t("site.builds.rollback")}
            </Button>
          </Show>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <Show
            when={(detail()?.builds?.length ?? 0) > 0}
            fallback={<p class="px-1 text-[12px] leading-[1.4] text-v2-text-text-muted">{t("site.builds.empty")}</p>}
          >
            <ul class="flex flex-col gap-1">
              <For each={detail()?.builds ?? []}>
                {(row, index) => {
                  const builds = () => detail()?.builds ?? []
                  const viewing = () => (build?.viewingBuild() ?? null) === row.id || (!build?.viewingBuild() && row.isPreview)
                  return (
                    <li class="rounded-[10px] px-2 py-2 hover:bg-v2-background-bg-layer-02">
                      <div class="flex items-baseline justify-between gap-2">
                        <span class="font-mono text-[12px] text-v2-text-text-base">{shortCommit(row.commit) || t("site.builds")}</span>
                        <span class="text-[11px] text-v2-text-text-muted">{statusLabel(row.status)}</span>
                      </div>
                      <Show when={subjects()[row.commit]}>
                        {(subject) => (
                          <p class="mt-0.5 line-clamp-2 text-[12px] leading-[1.35] text-v2-text-text-base">{subject()}</p>
                        )}
                      </Show>
                      <div class="mt-0.5 text-[11px] text-v2-text-text-muted">{when(row.createdAt, document.documentElement.lang || "en")}</div>
                      <div class="mt-1 flex flex-wrap gap-1">
                        <Show when={row.isLive}>
                          <span class="rounded-full bg-v2-background-bg-layer-03 px-1.5 text-[10px] text-v2-text-text-base">{t("site.builds.liveMark")}</span>
                        </Show>
                        <Show when={row.isPreview}>
                          <span class="rounded-full bg-v2-background-bg-layer-03 px-1.5 text-[10px] text-v2-text-text-base">{t("site.preview")}</span>
                        </Show>
                        <Show when={working(builds(), row, head(), index())}>
                          <span class="rounded-full bg-v2-background-bg-layer-03 px-1.5 text-[10px] text-v2-text-text-base">{t("site.builds.working")}</span>
                        </Show>
                        <Show when={viewing() && row.status === "ready"}>
                          <span class="rounded-full bg-v2-background-bg-layer-03 px-1.5 text-[10px] text-v2-text-text-base">{t("site.builds.shown")}</span>
                        </Show>
                      </div>
                      <Show when={row.error}>
                        <p class="mt-1 line-clamp-2 text-[11px] text-v2-text-text-muted">{row.error}</p>
                      </Show>
                      <Show when={row.status === "ready"}>
                        <div class="mt-2 flex flex-wrap gap-1">
                          <Button
                            size="small"
                            variant="ghost"
                            onClick={() => build?.viewBuild(row.isPreview ? null : row.id)}
                          >
                            {t("site.builds.view")}
                          </Button>
                          <Show when={!row.isLive}>
                            <Button
                              size="small"
                              variant="neutral"
                              onClick={() =>
                                dialog.show(() => (
                                  <GoLiveDialog
                                    build={build!}
                                    slug={slug()!}
                                    name={name()}
                                    deploymentId={row.id}
                                    onClose={() => dialog.close()}
                                  />
                                ))
                              }
                            >
                              {t("site.builds.live")}
                            </Button>
                          </Show>
                        </div>
                      </Show>
                    </li>
                  )
                }}
              </For>
            </ul>
          </Show>
        </div>
      </aside>
    </Show>
  )
}
