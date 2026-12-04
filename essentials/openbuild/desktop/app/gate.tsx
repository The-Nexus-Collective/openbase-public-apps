import { For, Match, Show, Switch } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { openBuildBridge } from "@opencode/gui-plugins/openbase/store"
import mark from "./mark.png"
import { t } from "./text"

/**
 * What OpenBuild shows before a workspace is there: the OpenBase.one sign-in, or an account without a workspace.
 * Nothing else of the app is reachable without them.
 */
export function OpenBuildGate() {
  const bridge = openBuildBridge
  const state = () => bridge()?.state()
  const run = (action: (b: NonNullable<ReturnType<typeof bridge>>) => Promise<unknown>) => {
    const b = bridge()
    if (b) void action(b).catch(b.fail)
  }

  return (
    <div data-slot="openbuild-gate" class="relative flex min-h-0 flex-1 flex-col bg-v2-background-bg-deep select-none">
      <div aria-hidden="true" class="absolute inset-x-0 top-0 h-10" data-tauri-drag-region />
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 opacity-70"
        style={{ background: "radial-gradient(60% 50% at 50% 0%, color-mix(in srgb, #6366f1 14%, transparent), transparent)" }}
      />
      <div class="relative flex flex-1 items-center justify-center overflow-auto px-6 py-12">
        <div class="flex w-full max-w-[440px] flex-col items-center text-center">
          <img src={mark} alt="" class="size-[72px] rounded-[18px] shadow-[var(--v2-elevation-raised)]" />
          <Switch>
            <Match when={!state()?.running || (state()?.signedIn && (state()?.workspaces.length ?? 0) > 0)}>
              <div class="mt-8 flex items-center gap-2 text-[13px] text-v2-text-text-muted">
                <Loader class="size-4" />
                <span>{t("signIn.connecting")}</span>
              </div>
            </Match>
            <Match when={!state()?.signedIn}>
              <h1 class="mt-7 text-[26px] font-semibold leading-tight tracking-[-0.01em] text-v2-text-text-base">
                {t("signIn.title")}
              </h1>
              <p class="mt-3 text-[14px] leading-[1.55] text-v2-text-text-muted">{t("signIn.description")}</p>
              <ul class="mt-7 flex w-full flex-col gap-3 text-start">
                <For each={["signIn.point.words", "signIn.point.workspace", "signIn.point.credit"] as const}>
                  {(point) => (
                    <li class="flex items-start gap-3 rounded-[10px] bg-v2-background-bg-base px-3.5 py-3 text-[13px] leading-[1.5] text-v2-text-text-base shadow-[var(--v2-elevation-raised)]">
                      <Icon name="check" class="mt-0.5 shrink-0 text-v2-state-fg-success" />
                      <span>{t(point)}</span>
                    </li>
                  )}
                </For>
              </ul>
              <Button
                variant={state()?.busy ? "loading" : "contrast"}
                size="large"
                class="mt-8 w-full justify-center"
                disabled={state()?.busy}
                onClick={() => run((b) => b.signIn())}
              >
                {t("signIn.action")}
              </Button>
              <Show when={state()?.busy}>
                <p class="mt-3 text-[12px] text-v2-text-text-faint">{t("signIn.waiting")}</p>
              </Show>
            </Match>
            <Match when={true}>
              <h1 class="mt-7 text-[22px] font-semibold leading-tight text-v2-text-text-base">{t("workspace.none.title")}</h1>
              <p class="mt-3 text-[14px] leading-[1.55] text-v2-text-text-muted">{t("workspace.none")}</p>
              <div class="mt-7 flex w-full flex-col gap-2">
                <Button
                  variant={state()?.busy ? "loading" : "contrast"}
                  size="large"
                  class="w-full justify-center"
                  disabled={state()?.busy}
                  onClick={() => run((b) => b.addWorkspace())}
                >
                  {t("workspace.add")}
                </Button>
                <Button variant="ghost-muted" class="w-full justify-center" onClick={() => run((b) => b.signOut())}>
                  {t("account.signOut")}
                </Button>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </div>
  )
}
