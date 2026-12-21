import { createResource, Show } from "solid-js"
import { openBuildBridge, type BuildableApp } from "@opencode/gui-plugins/openbase/store"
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

const NEW_APP_COLOR = "#64748b"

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

/** An app's own icon image, or its initials on its colour; a website shows its initials; a new app without a name yet draws a plus. */
export function AppMark(props: { tenant: string; app?: BuildableApp; name: string; size: number; existing?: boolean }) {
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
        <Mark
          label={props.app || props.existing ? initials(props.name) : "+"}
          color={props.app ? APP_COLORS[props.app.color] : NEW_APP_COLOR}
          size={props.size}
          radius={radius()}
        />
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

export type AppStatus = "live" | "preview" | "new"

export function appStatus(app: { published?: boolean; hasPreview?: boolean } | undefined): AppStatus {
  if (app?.published) return "live"
  if (app?.hasPreview) return "preview"
  return "new"
}

export function StatusBadge(props: { status: AppStatus }) {
  return (
    <span
      data-status={props.status}
      class="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium leading-none text-v2-text-text-muted data-[status=live]:text-v2-state-fg-success"
    >
      <span
        aria-hidden="true"
        class="size-1.5 rounded-full"
        classList={{
          "bg-v2-state-fg-success": props.status === "live",
          "bg-v2-state-fg-warning": props.status === "preview",
          "bg-v2-icon-icon-faint": props.status === "new",
        }}
      />
      {t(props.status === "live" ? "apps.status.live" : props.status === "preview" ? "apps.status.preview" : "apps.status.new")}
    </span>
  )
}
