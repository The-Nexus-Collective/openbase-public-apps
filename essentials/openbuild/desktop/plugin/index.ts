import { builtinCatalog } from "@opencode/plugin/gui/builtin"
import { Plugin } from "@opencode/plugin/gui"
import en from "./i18n/en"

export default Plugin.define({
  i18n: builtinCatalog({
    en,
    de: () => import("./i18n/de"),
    pl: () => import("./i18n/pl"),
    no: () => import("./i18n/no"),
  }),
})
