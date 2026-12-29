import { createResource, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { openBuildBridge, type BuildableApp } from "@opencode/gui-plugins/openbase/store"
import type { Status } from "./entries"
import { t } from "./text"

/** The app colours of OpenBase.one (APP_COLORS in the app SDK). */
const APP_COLORS: Record<BuildableApp["color"], string> = {
  blue: "#3b82f6",
  green: "#16a34a",
  orange: "#f97316",
  red: "#ef4444",
  purple: "#8b5cf6",
  teal: "#0d9488",
  amber: "#d97706",
  pink: "#ec4899",
  slate: "#64748b",
}

export function initials(name: string): string {
  const words = name.split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word))
  const first = words[0]?.[0] ?? ""
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : ""
  return (first + last).toLocaleUpperCase() || "?"
}

export function Mark(props: { label: string; color: string; size: number; radius?: number; class?: string }) {
  return (
    <span
      aria-hidden="true"
      class={`inline-flex shrink-0 select-none items-center justify-center font-semibold ${props.class ?? ""}`}
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "border-radius": `${props.radius ?? Math.round(props.size * 0.28)}px`,
        background: props.color,
        color: "#fff",
        "font-size": `${Math.max(10, Math.round(props.size * 0.4))}px`,
        "letter-spacing": "0.01em",
      }}
    >
      {props.label}
    </span>
  )
}

/** An app's own icon image, or its initials on its colour; a website shows a globe. */
export function AppMark(props: { tenant: string; app?: BuildableApp; name: string; size: number }) {
  const [image] = createResource(
    () => {
      const sha = props.app?.iconImage
      return sha ? { tenant: props.tenant, sha } : undefined
    },
    (input) => openBuildBridge()?.icon(input.tenant, input.sha).catch(() => undefined),
  )
  const radius = () => Math.round(props.size * 0.26)

  return (
    <Show
      when={image()}
      fallback={
        <Show
          when={props.app}
          fallback={
            <span
              aria-hidden="true"
              class="inline-flex shrink-0 items-center justify-center bg-v2-background-bg-layer-02 text-v2-icon-icon-base"
              style={{ width: `${props.size}px`, height: `${props.size}px`, "border-radius": `${radius()}px` }}
            >
              <Icon name="globe" />
            </span>
          }
        >
          {(app) => <Mark label={initials(props.name)} color={APP_COLORS[app().color]} size={props.size} radius={radius()} />}
        </Show>
      }
    >
      {(src) => (
        <img
          src={src()}
          alt=""
          class="shrink-0 object-cover"
          style={{ width: `${props.size}px`, height: `${props.size}px`, "border-radius": `${radius()}px` }}
        />
      )}
    </Show>
  )
}

export function StatusBadge(props: { status: Status; label?: string }) {
  return (
    <span data-status={props.status} class="inline-flex h-[18px] shrink-0 items-center gap-1.5 text-[12px] font-medium leading-none text-v2-text-text-muted">
      <span
        aria-hidden="true"
        class="size-1.5 rounded-full"
        classList={{
          "bg-v2-state-fg-success": props.status === "live",
          "bg-v2-state-fg-warning": props.status === "changed",
          "bg-v2-icon-icon-faint": props.status === "new" || props.status === "building" || props.status === "offline",
        }}
      />
      {props.label ?? t(`parts.status.${props.status}`)}
    </span>
  )
}
