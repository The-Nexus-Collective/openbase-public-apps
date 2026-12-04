import type { Configuration } from "electron-builder"
import { getConfig } from "./electron-builder.config"

// OpenBuild's packaging over OpenCode's (sync.sh copies this next to electron-builder.config.ts). desktop/build.sh
// packs the unpacked app only (`--dir`); it signs, merges the macOS architectures and writes the package itself.
const base = getConfig() as Configuration

const name = process.env.OPENBASE_DESKTOP_NAME ?? "OpenBuild"

const config: Configuration = {
  ...base,
  appId: process.env.OPENBASE_DESKTOP_BUNDLE ?? "one.openbase.openbuild",
  productName: name,
  // The launcher finds the program by its stem (the program's id) on Windows.
  executableName: process.env.OPENBASE_DESKTOP_STEM ?? "openbuild",
  artifactName: "openbuild-${os}-${arch}.${ext}",
  extraMetadata: {
    ...(typeof base.extraMetadata === "object" ? base.extraMetadata : {}),
    name: "openbuild",
    productName: name,
    version: process.env.OPENBASE_DESKTOP_VERSION ?? "0.0.0",
  },
  // OpenBase.one's launcher installs and updates OpenBuild; OpenCode's update feed is not OpenBuild's.
  publish: null,
  protocols: { name, schemes: ["openbuild"] },
  extraResources: [
    ...(Array.isArray(base.extraResources) ? base.extraResources : []),
    // The bridge, Node, the openbase CLI and git (desktop/build.sh stages them in openbuild/).
    { from: "openbuild/", to: "openbuild", filter: ["**/*"] },
  ],
  mac: {
    ...base.mac,
    category: "public.app-category.productivity",
    icon: "resources/icons/icon.icns",
    target: ["dir"],
  },
  win: { ...base.win, target: ["dir"] },
}

export default config
