// node desktop/universal.mjs <opencode-desktop-package> <x64.app> <arm64.app> <universal.app>
//
// Joins the two macOS builds into one app with @electron/universal (electron-builder's own dependency, resolved from
// OpenCode's desktop package). Native modules that OpenCode packs per architecture (node-pty, ffi-rs) sit at paths of
// their own in each app, so each app first gets the other's: then every file exists in both, Mach-O files that differ
// are joined with lipo, and the rest must be the same. The ad-hoc signatures Electron ships differ per architecture
// and build.sh signs the joined app again, so the bundles' signature folders go first.
import { cp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const [pkg, x64, arm64, out] = process.argv.slice(2).map((p) => path.resolve(p))
if (!pkg || !x64 || !arm64 || !out) throw new Error('usage: universal.mjs <desktop-package> <x64.app> <arm64.app> <out.app>')

const builder = createRequire(path.join(pkg, 'package.json')).resolve('app-builder-lib/package.json')
const { makeUniversalApp } = createRequire(builder)('@electron/universal')

const unpacked = (app) => path.join(app, 'Contents', 'Resources', 'app.asar.unpacked')
const exists = async (dir) => readdir(dir).then(() => true, () => false)

const unsign = async (dir) => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const child = path.join(dir, entry.name)
    if (entry.name === '_CodeSignature') await rm(child, { recursive: true, force: true })
    else await unsign(child)
  }
}
await Promise.all([unsign(x64), unsign(arm64)])

for (const [from, to] of [[x64, arm64], [arm64, x64]]) {
  if (await exists(unpacked(from))) await cp(unpacked(from), unpacked(to), { recursive: true, force: false, verbatimSymlinks: true })
}

await makeUniversalApp({
  x64AppPath: x64,
  arm64AppPath: arm64,
  outAppPath: out,
  force: true,
  mergeASARs: true,
  singleArchFiles: '**/*{darwin-arm64,darwin-x64}*{,/**}',
  x64ArchFiles: '{**/*{darwin-arm64,darwin-x64}*/**,**/*.node}',
})
console.log(`wrote ${out}`)
