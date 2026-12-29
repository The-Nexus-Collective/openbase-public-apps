import { createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import { Button } from "@opencode/ui/button"
import type { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import type { OpenBuildTextKey, Release, Review, ReviewPart, VisitorOpening } from "@opencode/gui-plugins/openbase/store"
import { Changes } from "./changes"
import type { OpenBuild, Work } from "./context"
import { DesignView } from "./design-view"
import { canTakeBack, confirmation, publishState } from "./publish"
import { either, t, when } from "./text"

/** While the agent works, the dialog looks again on its own until there is something to publish. */
const LOOK_AGAIN_MS = 5_000

type Done = "published" | "requested" | "undone"

/** The one way to publish, for an app, a website and several of them. `history` opens on what went live before. */
export function askPublish(dialog: ReturnType<typeof useDialog>, build: OpenBuild, work: Work, history = false) {
  const tenant = build.current()?.tenant
  if (tenant) void dialog.show(() => <PublishDialog build={build} tenant={tenant} work={work} history={history} onClose={() => dialog.close()} />)
}

/** What goes live, how it works and what is still missing, one button, and what went live before. */
function PublishDialog(props: { build: OpenBuild; tenant: string; work: Work; history: boolean; onClose: () => void }) {
  const [review, setReview] = createSignal<Review>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [done, setDone] = createSignal<Done>()
  const [undoing, setUndoing] = createSignal<Release>()
  const bridge = () => props.build.bridge
  const say = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))

  let open = true
  const load = async () => {
    const next = await bridge().review(props.tenant, props.work.whole)
    if (open) setReview(next)
  }
  const first = () => {
    setError(undefined)
    void load().catch(say)
  }
  onMount(first)
  const timer = setInterval(() => {
    if (review()?.busy && !busy()) void load().catch(() => undefined)
  }, LOOK_AGAIN_MS)
  onCleanup(() => {
    open = false
    clearInterval(timer)
  })

  const run = async (work: () => Promise<Done>) => {
    if (busy()) return
    setBusy(true)
    setError(undefined)
    setDone(undefined)
    try {
      setDone(await work())
      props.build.published()
    } catch (cause) {
      say(cause)
    }
    await load().catch(() => undefined)
    setBusy(false)
  }
  const publish = (read: Review) =>
    run(async () => ((await bridge().publish(props.tenant, props.work.whole, confirmation(read))).published ? "published" : "requested"))
  const takeBack = (release: Release) =>
    run(async () => {
      setUndoing(undefined)
      await bridge().takeBack(props.tenant, props.work.whole, release.id)
      return "undone"
    })

  const fresh = () => (props.history ? [] : (review()?.parts.filter((part) => part.state === "new") ?? []))
  const title = () => {
    if (props.history) return t("publish.history", { name: props.work.name })
    return props.work.key === "parts" ? t("publish.ask.several") : t("publish.ask", { name: props.work.name })
  }
  const offered = () => (fresh().length && done() !== "requested" ? review() : undefined)
  const action = (read: Review): OpenBuildTextKey => {
    if (!read.viewer.mayPublish) return "publish.request"
    return read.calls.length ? "publish.allow" : "publish"
  }

  return (
    <Dialog size="large" fit>
      <Show
        when={undoing()}
        fallback={
          <>
            <DialogHeader>
              <DialogTitleGroup
                title={title()}
                description={<Show when={!props.history && !done() && review()}>{(read) => t(`publish.state.${publishState(read())}`)}</Show>}
              />
            </DialogHeader>
            <DialogBody>
              <div class="flex min-h-0 flex-col gap-5 overflow-y-auto px-4 pb-1 text-[13px] leading-[1.5] text-v2-text-text-base">
                <div aria-live="polite" class="flex flex-col gap-2 empty:hidden">
                  <Show when={done()}>{(what) => <Result what={what()} parts={review()?.parts ?? []} build={props.build} />}</Show>
                  <Show when={error()}>{(message) => <p role="alert" class="text-v2-state-fg-danger">{message()}</p>}</Show>
                </div>
                <Show when={review()} fallback={<Show when={!error()}><Loader class="mx-auto my-6 size-5" /></Show>}>
                  {(read) => (
                    <>
                      <Show when={!props.history}>
                        <ul aria-label={t("publish.parts")} class="flex flex-col divide-y divide-v2-border-border-muted rounded-[10px] border border-v2-border-border-muted">
                          <For each={read().parts} fallback={<li class="px-3.5 py-3 text-v2-text-text-muted">{t("bundle.view.none")}</li>}>
                            {(part) => <Part part={part} build={props.build} onLeave={props.onClose} />}
                          </For>
                        </ul>
                      </Show>
                      <Show when={!props.history && read().calls.length}>
                        <Section title={t("publish.calls")}>
                          <ul class="flex list-disc flex-col gap-1 ps-4">
                            <For each={read().calls}>
                              {(call) => <li>{t("publish.calls.sentence", { caller: call.caller, what: call.what, holder: call.holder })}</li>}
                            </For>
                          </ul>
                          <p class="text-[12px] text-v2-text-text-muted">{t("publish.calls.hint")}</p>
                        </Section>
                      </Show>
                      <Show when={props.history && !read().releases.length}>
                        <p class="text-v2-text-text-muted">{t("publish.history.none")}</p>
                      </Show>
                      <Show when={read().releases.length}>
                        <Section title={t("publish.releases")}>
                          <ul class="flex flex-col">
                            <For each={read().releases}>
                              {(release) => (
                                <ReleaseRow release={release} busy={busy()} onUndo={canTakeBack(release, read().viewer.isAdmin) ? () => setUndoing(release) : undefined} />
                              )}
                            </For>
                          </ul>
                        </Section>
                      </Show>
                    </>
                  )}
                </Show>
              </div>
            </DialogBody>
            <DialogFooter>
              <Show when={offered()} fallback={<PlainFooter failed={!review() && !!error()} onRetry={first} onClose={props.onClose} />}>
                {(read) => (
                  <>
                    <p class="min-w-0 flex-1 self-center text-[12px] leading-[1.45] text-v2-text-text-muted">
                      {!read().viewer.mayPublish ? t("publish.member") : fresh().length > 1 ? t("publish.together") : ""}
                    </p>
                    <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
                      {t("publish.cancel")}
                    </Button>
                    <Button variant={busy() ? "loading" : "contrast"} disabled={busy() || publishState(read()) !== "ready"} onClick={() => void publish(read())}>
                      {t(action(read()))}
                    </Button>
                  </>
                )}
              </Show>
            </DialogFooter>
          </>
        }
      >
        {(release) => <TakeBack release={release()} onCancel={() => setUndoing(undefined)} onConfirm={() => void takeBack(release())} />}
      </Show>
    </Dialog>
  )
}

function PlainFooter(props: { failed: boolean; onRetry: () => void; onClose: () => void }) {
  return (
    <>
      <Show when={props.failed}>
        <Button variant="ghost" onClick={props.onRetry}>
          {t("publish.retry")}
        </Button>
      </Show>
      <Button variant="neutral" onClick={props.onClose}>
        {t("publish.close")}
      </Button>
    </>
  )
}

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="flex flex-col gap-2">
      <h3 class="font-medium">{props.title}</h3>
      {props.children}
    </section>
  )
}

/** What happened, and where to see it. */
function Result(props: { what: Done; parts: readonly ReviewPart[]; build: OpenBuild }) {
  const reachable = () => (props.what === "published" ? props.parts.filter((part) => part.state === "current" && (part.kind === "app" || part.site?.url)) : [])
  return (
    <div class="flex flex-col items-start gap-2 rounded-[10px] bg-v2-background-bg-layer-01 px-3.5 py-3">
      <p role="status" class="flex items-start gap-2">
        <Icon name="circle-check" class="mt-0.5 shrink-0 text-v2-state-fg-success" />
        <span>{t(`publish.done.${props.what}`)}</span>
      </p>
      <Show when={reachable().length}>
        <ul class="flex flex-col gap-1.5 ps-6">
          <For each={reachable()}>
            {(part) => (
              <li class="flex flex-wrap items-center gap-x-3">
                <Button size="small" variant="neutral" icon="square-arrow-top-right" onClick={() => props.build.openLive(part.slug, part.site?.url ?? null)}>
                  {t("publish.open", { name: part.name })}
                </Button>
                <Show when={part.site?.url}>{(url) => <span class="break-all text-[12px] text-v2-text-text-muted">{url()}</span>}</Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

const GATE_KINDS = ["build", "models", "contracts", "tests", "design", "data", "calls", "used", "unfinished"] as const
const isGateKind = (kind: string): kind is (typeof GATE_KINDS)[number] => GATE_KINDS.some((known) => known === kind)

function Part(props: { part: ReviewPart; build: OpenBuild; onLeave: () => void }) {
  const passed = () => props.part.ok || props.part.awaitingConfirmation === true
  const blocked = () => props.part.state !== "current" && !passed()
  const label = (): OpenBuildTextKey => (props.part.state === "current" ? "publish.part.current" : passed() ? "publish.part.ready" : "publish.part.notReady")

  return (
    <li class="flex flex-col gap-2.5 px-3.5 py-3">
      <div class="flex items-center gap-2.5">
        <Icon name={props.part.kind === "site" ? "outline-globe" : "window-cursor"} class="shrink-0 text-v2-icon-icon-muted" />
        <span class="min-w-0 flex-1 truncate font-medium">{props.part.name}</span>
        <span class="shrink-0 text-[12px]" classList={{ "text-v2-state-fg-success": !blocked(), "text-v2-text-text-muted": blocked() }}>
          {t(label())}
        </span>
      </div>
      <Show when={props.part.neededBy?.length ? props.part.neededBy : undefined}>
        {(needed) => <p class="ps-[26px] text-[12px] text-v2-text-text-muted">{t("publish.neededBy", { parts: needed().join(", ") })}</p>}
      </Show>
      <Show when={props.part.state !== "current" && props.part.pending?.length ? props.part.pending : undefined}>
        {(pending) => (
          <div class="ps-[26px]">
            <Changes changes={pending()} label={t("publish.changes")} build={props.build} onLeave={props.onLeave} />
          </div>
        )}
      </Show>
      <Show when={props.part.state === "new" && props.part.opens?.length ? props.part.opens : undefined}>{(opens) => <NewlyPublic opens={opens()} />}</Show>
      <Show when={blocked()}>
        <div class="flex flex-col gap-1.5 ps-[26px]">
          <p>{t("publish.missing")}</p>
          <ul class="flex list-disc flex-col gap-1 ps-4">
            <For each={props.part.kinds.filter(isGateKind)}>{(kind) => <li>{t(`publish.gate.${kind}`)}</li>}</For>
          </ul>
          <Show when={props.part.reasons.length}>
            <details class="text-[12px] text-v2-text-text-muted">
              <summary class="cursor-pointer">{t("publish.details")}</summary>
              <ul lang="en" class="mt-1 flex list-disc flex-col gap-1 ps-4">
                <For each={props.part.reasons}>{(reason) => <li>{reason}</li>}</For>
              </ul>
            </details>
          </Show>
        </div>
      </Show>
      <Show when={props.part.state !== "current" && props.part.site?.missing.length ? props.part.site.missing : undefined}>
        {(missing) => (
          <div class="flex flex-col gap-1.5 ps-[26px] text-v2-text-text-muted">
            <p>{t("publish.site.missing")}</p>
            <ul class="flex list-disc flex-col gap-1 ps-4">
              <For each={missing()}>{(item) => <li>{t(`publish.site.${item}`)}</li>}</For>
            </ul>
          </div>
        )}
      </Show>
      <Show when={props.part.design}>
        {(design) => (
          <details class="ps-[26px]" open={design().status !== "confirmed"}>
            <summary class="mb-2 cursor-pointer text-v2-text-text-muted">{t("publish.how")}</summary>
            <DesignView design={design()} />
          </details>
        )}
      </Show>
    </li>
  )
}

/** What anyone on the internet sees with this version and could not before. It stops nobody from publishing. */
function NewlyPublic(props: { opens: readonly VisitorOpening[] }) {
  const labels = (fields: VisitorOpening["fields"]) => fields.map((field) => field.label).join(", ")
  const files = (opening: VisitorOpening) => opening.fields.filter((field) => field.file)
  return (
    <div class="flex flex-col gap-1.5 ps-[26px]">
      <p class="flex items-center gap-2 font-medium">
        <Icon name="outline-globe" class="shrink-0 text-v2-state-fg-warning" />
        {t("publish.opens")}
      </p>
      <ul class="flex list-disc flex-col gap-1 ps-4">
        <For each={props.opens}>
          {(opening) => (
            <li>
              {opening.fields.length ? `${opening.label}: ${labels(opening.fields)}` : opening.label}
              <Show when={opening.onlyIf.length}>
                <p class="text-v2-text-text-muted">{t("publish.opens.onlyIf", { fields: either(opening.onlyIf) })}</p>
              </Show>
              <Show when={files(opening).length}>
                <p class="text-v2-text-text-muted">{t("publish.opens.files", { fields: labels(files(opening)) })}</p>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <p class="text-v2-text-text-muted">{t("publish.opens.hint")}</p>
    </div>
  )
}

const names = (parts: readonly { name: string }[]) => parts.map((part) => part.name).join(", ")

function ReleaseRow(props: { release: Release; busy: boolean; onUndo?: () => void }) {
  return (
    <li class="flex items-center gap-3 border-t border-v2-border-border-muted py-2 first:border-t-0">
      <div class="min-w-0 flex-1">
        <p>{t(props.release.kind === "rollback" ? "publish.releases.back" : "publish.releases.live", { parts: names(props.release.parts) })}</p>
        <p class="text-[12px] text-v2-text-text-faint">
          {[when(props.release.at), props.release.by, props.release.undoneById ? t("publish.releases.undone") : ""].filter(Boolean).join(" · ")}
        </p>
      </div>
      <Show when={props.onUndo}>
        {(undo) => (
          <Button size="small" variant="ghost" disabled={props.busy} onClick={undo()}>
            {t("publish.undo")}
          </Button>
        )}
      </Show>
    </li>
  )
}

function TakeBack(props: { release: Release; onCancel: () => void; onConfirm: () => void }) {
  const before = () => props.release.parts.filter((part) => !part.first)
  const added = () => props.release.parts.filter((part) => part.first)
  return (
    <>
      <DialogHeader>
        <DialogTitleGroup title={t("publish.undo.ask")} />
      </DialogHeader>
      <DialogBody class="px-4">
        <div class="flex flex-col gap-2 text-[13px] leading-[1.5] text-v2-text-text-base">
          <Show when={before().length}>
            <p>{t("publish.undo.before", { parts: names(before()) })}</p>
          </Show>
          <Show when={added().length}>
            <p>{t("publish.undo.offline", { parts: names(added()) })}</p>
          </Show>
          <Show when={props.release.losers?.length ? props.release.losers : undefined}>
            {(losers) => <p class="text-v2-state-fg-warning">{t("publish.undo.losers", { parts: losers().join(", ") })}</p>}
          </Show>
          <p>{t("publish.undo.kept")}</p>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={props.onCancel}>
          {t("publish.cancel")}
        </Button>
        <Button variant="contrast" onClick={props.onConfirm}>
          {t("publish.undo")}
        </Button>
      </DialogFooter>
    </>
  )
}
