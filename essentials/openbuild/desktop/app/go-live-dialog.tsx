import { createResource, createSignal, For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import type { OpenBuild } from "./context"
import { manageSiteLabel, t } from "./text"

function checklistLabel(item: string): string {
  if (item === "readyBuild") return t("site.checklist.readyBuild")
  if (item === "previewShared") return t("site.checklist.previewShared")
  if (item === "ownDomain") return t("site.checklist.ownDomain")
  if (item === "legalPages") return t("site.checklist.legalPages")
  return item
}

/**
 * Makes a website live that OpenWebsite still holds, or one chosen version of any website. The platform itself checks that
 * what the website reads from apps is there, so its line of OpenWebsite's list stays out.
 */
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
                    <For each={list().filter((row) => row.item !== "appContracts")}>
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
                {t("publish.cancel")}
              </Button>
              <Button variant="contrast" disabled={busy() || detail.loading} onClick={() => void confirm()}>
                {t("publish")}
              </Button>
            </>
          }
        >
          <Button variant="ghost" onClick={props.onClose}>
            {t("publish.close")}
          </Button>
          <Button
            variant="neutral"
            onClick={() => {
              props.onClose()
              void props.build.manage(props.slug, detail()?.managePath)
            }}
          >
            {detail() ? manageSiteLabel(detail()!) : t("manage.open")}
          </Button>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}
