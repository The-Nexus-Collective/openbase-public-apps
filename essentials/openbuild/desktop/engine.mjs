// The browser engine for the package, as OpenCode publishes and signs it. engine.json pins it by hash.
//
//   node engine.mjs <opencode-checkout> <cache-dir> <out-dir> <system…>
//     <out-dir> gets one archive per system (macos-arm64, macos-x64, windows-x64, linux-x64) and the index.json
//     the program reads. Stops when this OpenCode wants another engine than the one pinned.
//   node engine.mjs <opencode-checkout> --pin
//     After an update of OpenCode: writes the engine it wants into engine.json.
//
// The archives stay as they are: macOS and Windows run them for their signature, which any change breaks.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FEED = 'https://opencode.ai/update/api/latest/browser-engine/opencode'
const pins = new URL('./engine.json', import.meta.url)
const systems = ['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64']

const [checkout, cache, out, ...asked] = process.argv.slice(2)
if (!checkout || !cache || (cache !== '--pin' && !asked.length)) throw new Error('usage: engine.mjs <opencode-checkout> <cache-dir> <out-dir> <system…> | <opencode-checkout> --pin')

const installer = readFileSync(join(checkout, 'packages/desktop/crates/browser-pane/src/installer.rs'), 'utf8')
const revision = /^pub const ENGINE_REVISION: u32 = (\d+);$/m.exec(installer)?.[1]
if (!revision) throw new Error('OpenCode no longer names its engine revision where it did')
const fits = ({ version }) => version.endsWith(`-${revision}`)

/** curl, because Windows reports a revocation server it cannot reach as an error of the connection, which only --retry-all-errors tries again. */
function get(url, file) {
  execFileSync('curl', ['-fsSL', '--retry', '6', '--retry-all-errors', '-o', file, url], { stdio: ['ignore', 'inherit', 'inherit'] })
}

if (cache === '--pin') {
  const feed = await (await fetch(FEED)).json()
  const revoked = feed.metadata.revoked_versions ?? []
  const engine = [{ version: feed.version, targets: feed.metadata.targets }, ...(feed.metadata.history ?? [])].find((e) => fits(e) && !revoked.includes(e.version))
  if (!engine) throw new Error(`the feed has no engine of revision ${revision}`)
  const targets = Object.fromEntries(systems.map((name) => [name, { url: engine.targets[name].url, size: engine.targets[name].size, sha256: engine.targets[name].sha256 }]))
  writeFileSync(pins, `${JSON.stringify({ version: engine.version, targets }, null, 2)}\n`)
  console.log(`pinned ${engine.version}`)
} else {
  const engine = JSON.parse(readFileSync(pins, 'utf8'))
  if (!fits(engine)) throw new Error(`OpenCode wants engine revision ${revision}, engine.json pins ${engine.version}: run engine.mjs <opencode-checkout> --pin`)
  mkdirSync(cache, { recursive: true })
  mkdirSync(out, { recursive: true })
  const targets = {}
  for (const system of asked) {
    const { url, size, sha256 } = engine.targets[system]
    const name = url.split('/').at(-1)
    const file = join(cache, name)
    const right = () => existsSync(file) && createHash('sha256').update(readFileSync(file)).digest('hex') === sha256
    if (!right()) get(url, file)
    if (!right()) throw new Error(`${url} does not match its pinned hash`)
    copyFileSync(file, join(out, name))
    targets[system] = { url: name, size, sha256 }
    console.log(`${name}  ${(size / 1e6).toFixed(1)} MB`)
  }
  writeFileSync(join(out, 'index.json'), `${JSON.stringify({ version: engine.version, metadata: { targets, revoked_versions: [], history: [] } }, null, 2)}\n`)
}
