import { createSignal, For, onMount, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useDialog, useDialogLayer } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { TextInput } from "@opencode/ui/text-input"
import { Tooltip } from "@opencode/ui/tooltip"
import type { Website, WebsiteDomain } from "@opencode/gui-plugins/openbase/store"
import type { OpenBuild, Part } from "./context"
import { deleteRefusal, t, when } from "./text"

const said = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export function RenameDialog(props: { part: Part; tenant: string; build: OpenBuild }) {
  const title = () => t(props.part.kind === "site" ? "site.rename.title" : "app.rename.title")
  const dialog = useDialog()
  const layer = useDialogLayer()
  const close = () => dialog.close(layer?.id)
  const [name, setName] = createSignal(props.part.name)
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const valid = () => {
    const value = name().trim()
    return value !== props.part.name && value.length <= 80 && /[\p{L}\p{N}\p{S}]/u.test(value) && !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value)
  }
  const submit = async () => {
    if (busy() || !valid()) return
    setBusy(true)
    setFailed(false)
    try {
      await props.build.rename(props.tenant, props.part, name().trim())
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
        <DialogTitleGroup title={title()} />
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
            aria-label={title()}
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
          <p class="text-[13px] text-v2-text-text-muted">{t(props.part.kind === "site" ? "site.rename.hint" : "app.rename.hint")}</p>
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

/** The same grace as `DELETE_GRACE_DAYS` in `packages/services`. This app cannot import it. */
const DELETE_GRACE_DAYS = 30

function deleteWarning(part: Part): string[] {
  const lines = [t("app.delete.app.workspace", { name: part.name })]
  if (part.usedBy.length) lines.push(t("app.delete.usedBy", { names: part.usedBy.join(", ") }))
  if (part.directory) lines.push(t("app.delete.app.local"))
  lines.push(t("app.delete.app.undo", { days: DELETE_GRACE_DAYS }), t("app.delete.app.after"), t("app.delete.app.admin"))
  return lines
}

export function DeleteDialog(props: { part: Part; tenant: string; build: OpenBuild; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false)
  const [reason, setReason] = createSignal<string | undefined>()
  const refused = () => reason() !== undefined

  const confirm = async () => {
    setBusy(true)
    try {
      const result = await props.build.remove(props.tenant, props.part)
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
          title={refused() ? t("app.delete.kept", { name: props.part.name }) : t("app.delete.title", { name: props.part.name })}
        />
      </DialogHeader>
      <DialogBody class="px-4">
        <Show
          when={refused()}
          fallback={
            <ul class="flex list-disc flex-col gap-2 ps-4 text-[13px] leading-[1.5] text-v2-text-text-base">
              <For each={deleteWarning(props.part)}>{(line) => <li>{line}</li>}</For>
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
          <Button
            variant="neutral"
            onClick={() => {
              props.onClose()
              void props.build.manage(props.part.slug)
            }}
          >
            {t("manage.open")}
          </Button>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}

export function OfflineDialog(props: { part: Part; tenant: string; build: OpenBuild; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const confirm = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await props.build.setOffline(props.tenant, props.part, true)
      props.onClose()
    } catch (cause) {
      setError(said(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("site.offline.title", { name: props.part.name })} />
      </DialogHeader>
      <DialogBody class="gap-3 px-4 text-[13px] leading-[1.5] text-v2-text-text-base">
        <p>{t("site.offline.body")}</p>
        <Show when={error()}>{(message) => <p role="alert" class="text-v2-state-fg-danger">{message()}</p>}</Show>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
          {t("app.delete.cancel")}
        </Button>
        <Button variant={busy() ? "loading" : "contrast"} disabled={busy()} onClick={() => void confirm()}>
          {t("site.offline")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

/** The addresses of a website: what to enter where the domain is managed, and how far each one is. */
export function DomainsDialog(props: { part: Part; tenant: string; build: OpenBuild; onClose: () => void }) {
  const [site, setSite] = createSignal<Website>()
  const [name, setName] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const bridge = () => props.build.bridge

  const run = async (work: () => Promise<Website>) => {
    if (busy()) return false
    setBusy(true)
    setError(undefined)
    try {
      setSite(await work())
      return true
    } catch (cause) {
      setError(said(cause))
      return false
    } finally {
      setBusy(false)
    }
  }
  const load = () => void run(() => bridge().website(props.tenant, props.part.slug))
  onMount(load)
  const change = (action: "add" | "check" | "remove", domain: string) => run(() => bridge().domain(props.tenant, props.part.slug, action, domain))
  const add = async () => {
    const domain = name().trim()
    if (domain && (await change("add", domain))) setName("")
  }

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup title={t("site.domains.of", { name: props.part.name })} />
      </DialogHeader>
      <DialogBody>
        <div class="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pb-1 text-[13px] leading-[1.5] text-v2-text-text-base">
          <Show when={site()} fallback={<Show when={!error()}><Loader class="mx-auto my-6 size-5" /></Show>}>
            {(current) => (
              <>
                <p class="text-v2-text-text-muted">
                  {t(current().domains.length ? "site.domains.always" : "site.domains.none", { address: new URL(current().address).host })}
                </p>
                <Show when={current().domains.length}>
                  <ul class="flex flex-col gap-3">
                    <For each={current().domains}>
                      {(domain) => (
                        <Domain
                          domain={domain}
                          manage={current().mayManageDomains}
                          busy={busy()}
                          onCheck={() => void change("check", domain.domain)}
                          onRemove={() => void change("remove", domain.domain)}
                        />
                      )}
                    </For>
                  </ul>
                </Show>
                <Show when={current().mayManageDomains} fallback={<p class="text-v2-text-text-muted">{t("site.domains.adminsOnly")}</p>}>
                  <form
                    class="flex items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void add()
                    }}
                  >
                    <TextInput
                      appearance="large"
                      class="!w-full min-w-0 flex-1"
                      aria-label={t("site.domains.label")}
                      placeholder={t("site.domains.placeholder")}
                      value={name()}
                      maxlength={260}
                      autocomplete="off"
                      autocapitalize="none"
                      spellcheck={false}
                      disabled={busy()}
                      onInput={(event) => setName(event.currentTarget.value)}
                    />
                    <Button type="submit" variant="neutral" disabled={busy() || !name().trim()}>
                      {t("site.domains.add")}
                    </Button>
                  </form>
                </Show>
              </>
            )}
          </Show>
          <Show when={error()}>{(message) => <p role="alert" class="text-v2-state-fg-danger">{message()}</p>}</Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <Show when={!site() && error()}>
          <Button variant="ghost" onClick={load}>
            {t("publish.retry")}
          </Button>
        </Show>
        <Button variant="neutral" onClick={props.onClose}>
          {t("publish.close")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

function Domain(props: { domain: WebsiteDomain; manage: boolean; busy: boolean; onCheck: () => void; onRemove: () => void }) {
  const [asking, setAsking] = createSignal(false)
  const waits = () => (props.domain.state === "serving" ? undefined : props.domain.state)

  return (
    <li class="flex flex-col gap-3 rounded-[10px] border border-v2-border-border-muted p-3.5">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span class="min-w-0 break-all font-medium">{props.domain.domain}</span>
        <span class="text-[12px]" classList={{ "text-v2-state-fg-success": !waits(), "text-v2-text-text-muted": !!waits() }}>
          {t(`site.domains.state.${props.domain.state}`)}
        </span>
        <Show when={props.manage && !asking()}>
          <span class="ms-auto flex gap-1">
            <Show when={waits()}>
              <Button size="small" variant="ghost" disabled={props.busy} onClick={props.onCheck}>
                {t("site.domains.check")}
              </Button>
            </Show>
            <Button size="small" variant="ghost" disabled={props.busy} aria-label={`${t("site.domains.remove")}: ${props.domain.domain}`} onClick={() => setAsking(true)}>
              {t("site.domains.remove")}
            </Button>
          </span>
        </Show>
      </div>
      <Show when={asking()}>
        <div role="group" aria-label={t("site.domains.removeTitle", { domain: props.domain.domain })} class="flex flex-col gap-2 rounded-[8px] bg-v2-background-bg-layer-01 p-3">
          <p>{t("site.domains.removeBody")}</p>
          <div class="flex justify-end gap-2">
            <Button size="small" variant="ghost" disabled={props.busy} onClick={() => setAsking(false)}>
              {t("app.delete.cancel")}
            </Button>
            <Button size="small" variant="danger" disabled={props.busy} onClick={props.onRemove}>
              {t("site.domains.remove")}
            </Button>
          </div>
        </div>
      </Show>
      <Show when={waits()}>
        {(state) => (
          <>
            <p class="text-v2-text-text-muted">{t(`site.domains.hint.${state()}`)}</p>
            <ul class="flex flex-col gap-2">
              <For each={props.domain.records}>
                {(record) => (
                  <li class="grid grid-cols-[3rem_minmax(0,1fr)_minmax(0,1.4fr)] gap-x-4 rounded-[8px] bg-v2-background-bg-layer-01 p-3 text-[12px]">
                    <span>
                      <span class="block text-v2-text-text-muted">{t("site.domains.type")}</span>
                      <code>{record.type}</code>
                    </span>
                    <Copyable label={t("site.domains.recordName")} value={record.name} />
                    <Copyable label={t("site.domains.value")} value={record.value} />
                  </li>
                )}
              </For>
            </ul>
            <Show when={props.domain.checkedAt}>
              {(at) => <p class="text-[12px] text-v2-text-text-faint">{t("site.domains.checked", { date: when(at()) })}</p>}
            </Show>
          </>
        )}
      </Show>
    </li>
  )
}

function Copyable(props: { label: string; value: string }) {
  const [copied, setCopied] = createSignal(false)
  const label = () => t(copied() ? "site.domains.copied" : "site.domains.copy")
  const copy = () => void navigator.clipboard.writeText(props.value).then(() => setCopied(true)).catch(() => undefined)
  return (
    <span class="flex min-w-0 items-start gap-1">
      <span class="min-w-0 flex-1">
        <span class="block text-v2-text-text-muted">{props.label}</span>
        <code class="break-all">{props.value}</code>
      </span>
      <Tooltip value={label()} placement="top">
        <IconButton variant="ghost-muted" size="small" icon={<Icon name={copied() ? "check" : "copy"} />} aria-label={`${label()}: ${props.label}`} onClick={copy} onBlur={() => setCopied(false)} />
      </Tooltip>
    </span>
  )
}
