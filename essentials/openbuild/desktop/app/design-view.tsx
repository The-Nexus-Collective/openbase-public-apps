import { For, Show, type ParentProps } from "solid-js"
import type { PartDesign } from "@opencode/gui-plugins/openbase/store"
import { t } from "./text"

function Block(props: ParentProps<{ title: string; hint?: string }>) {
  return (
    <section class="flex flex-col gap-1.5">
      <h4 class="font-medium text-v2-text-text-base">{props.title}</h4>
      {props.children}
      <Show when={props.hint}>{(hint) => <p class="text-[12px] text-v2-text-text-faint">{hint()}</p>}</Show>
    </section>
  )
}

function Lines(props: { lines: readonly string[] }) {
  return (
    <ul class="flex list-disc flex-col gap-1 ps-4">
      <For each={props.lines}>{(line) => <li>{line}</li>}</For>
    </ul>
  )
}

/** How an app works, in the words the agent wrote for the person: what holds, what was chosen, what is shared, and the examples its tests check. */
export function DesignView(props: { design: PartDesign }) {
  return (
    <div class="flex flex-col gap-4 rounded-[10px] bg-v2-background-bg-layer-01 px-3.5 py-3 text-[13px] leading-[1.5] text-v2-text-text-muted">
      <p class="whitespace-pre-wrap text-v2-text-text-base">{props.design.summary}</p>
      <Show when={props.design.rules.length}>
        <Block title={t("publish.how.rules")}>
          <Lines lines={props.design.rules.map((rule) => rule.text)} />
        </Block>
      </Show>
      <Show when={props.design.decisions.length}>
        <Block title={t("publish.how.decisions")} hint={t("publish.how.decisions.hint")}>
          <Lines lines={props.design.decisions} />
        </Block>
      </Show>
      <Show when={props.design.sharing.gives.length + props.design.sharing.uses.length}>
        <Block title={t("publish.how.sharing")}>
          <Show when={props.design.sharing.gives.length}>
            <p>{t("publish.how.gives")}</p>
            <Lines lines={props.design.sharing.gives} />
          </Show>
          <Show when={props.design.sharing.uses.length}>
            <p>{t("publish.how.uses")}</p>
            <Lines lines={props.design.sharing.uses} />
          </Show>
        </Block>
      </Show>
      <Show when={props.design.scenarios.length}>
        <Block title={t("publish.how.examples")}>
          <ul class="flex flex-col gap-2">
            <For each={props.design.scenarios}>
              {(scenario) => (
                <li class="rounded-[8px] border border-v2-border-border-muted bg-v2-background-bg-base px-3 py-2">
                  <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                    <dt class="text-v2-text-text-faint">{t("publish.how.given")}</dt>
                    <dd class="min-w-0">{scenario.given}</dd>
                    <dt class="text-v2-text-text-faint">{t("publish.how.when")}</dt>
                    <dd class="min-w-0">{scenario.when}</dd>
                    <dt class="text-v2-text-text-faint">{t(scenario.refused ? "publish.how.refused" : "publish.how.then")}</dt>
                    <dd class="min-w-0">{scenario.then}</dd>
                  </dl>
                </li>
              )}
            </For>
          </ul>
        </Block>
      </Show>
    </div>
  )
}
