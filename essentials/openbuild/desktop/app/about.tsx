import { useDialog } from "@opencode/ui/context/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { ExternalLink } from "@/runtime/platform/external-link"
import { showToast } from "@/shell/notifications/toast"
import mark from "./mark.png"
import { t } from "./text"
import { OPENCODE_TAG } from "./upstream"

/**
 * OpenBuild's About page: what it is and whose program it is, then OpenCode, which it is built on, with its
 * license, trademark and third-party notices.
 */
export function OpenBuildAbout(_props: { active: boolean }) {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const version = () => platform.version ?? language.t("settings.about.devVersion")

  const showNotices = async () => {
    const loaded = await import("@/settings/about/notices/dialog").catch(() => undefined)
    if (!loaded) return showToast({ variant: "error", title: language.t("settings.about.notices.loadFailed") })
    void dialog.show(() => <loaded.default />)
  }

  return (
    <div class="settings-about-content">
      <div class="settings-about-intro items-center">
        <img src={mark} alt="" class="size-16 rounded-[16px] shadow-[var(--v2-elevation-raised)]" />
        <div class="flex flex-col gap-1">
          <p class="text-[18px] font-semibold text-v2-text-text-base">OpenBuild</p>
          <p class="select-text">
            {language.rich("settings.about.version", { version: <bdi dir="ltr">{version()}</bdi> })}
          </p>
        </div>
      </div>

      <div class="settings-about-details max-w-[420px]">
        <p class="text-v2-text-text-base">{t("about.description")}</p>
        <p>
          {t("about.platform")}{" "}
          <ExternalLink href="https://openbase.one">
            <bdi dir="ltr">openbase.one</bdi>
          </ExternalLink>
        </p>
      </div>

      <div class="settings-about-details settings-about-faint">
        <p>
          {t("about.opencode", { version: OPENCODE_TAG.replace(/^v/, "") })}{" "}
          <ExternalLink href="https://opencode.ai">
            <bdi dir="ltr">opencode.ai</bdi>
          </ExternalLink>
        </p>
        <p>
          <ExternalLink href="https://github.com/anomalyco/opencode/graphs/contributors">{t("about.contributors")}</ExternalLink>
        </p>
        <p>{t("about.license")}</p>
        <p>{t("about.trademark")}</p>
        <p>
          <button type="button" class="settings-about-link" onClick={() => void showNotices()}>
            {language.t("settings.about.notices.title")}
          </button>
        </p>
      </div>
    </div>
  )
}
