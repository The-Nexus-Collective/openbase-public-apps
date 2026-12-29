// node join.mjs <x64.app> <arm64.app> <universal.app>
//
// Joins the two macOS builds into one app. OpenCode builds one per architecture and has no universal one. Every
// file must exist in both: programs and libraries are joined with lipo, everything else must be the same.
// build.sh signs the joined app, so the ad-hoc signatures of the halves are left out.

import { execFileSync } from 'node:child_process'
import { cpSync, lstatSync, readFileSync, readdirSync, readlinkSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [x64, arm64, out] = process.argv.slice(2).map((path) => resolve(path))
if (!out) throw new Error('usage: join.mjs <x64.app> <arm64.app> <universal.app>')

const MACH_O = new Set(['cffaedfe', 'cefaedfe', 'cafebabe', 'cafebabf'])
const isProgram = (bytes) => MACH_O.has(bytes.subarray(0, 4).toString('hex'))

/** Every file and link below `root`, by its path there. */
function files(root, at = '') {
  return readdirSync(join(root, at), { withFileTypes: true }).flatMap((entry) => {
    const path = join(at, entry.name)
    if (entry.name === '_CodeSignature') return []
    return entry.isDirectory() ? files(root, path) : [path]
  })
}

const [inX64, inArm64] = [files(x64), files(arm64)]
const alone = [...inX64.filter((path) => !inArm64.includes(path)), ...inArm64.filter((path) => !inX64.includes(path))]
if (alone.length) throw new Error(`only in one of the two apps: ${alone.join(', ')}`)

rmSync(out, { recursive: true, force: true })
cpSync(arm64, out, { recursive: true, verbatimSymlinks: true, filter: (path) => !path.endsWith('/_CodeSignature') })
const different = []
for (const path of inArm64) {
  const [one, other] = [join(x64, path), join(arm64, path)]
  if (lstatSync(other).isSymbolicLink()) {
    if (!lstatSync(one).isSymbolicLink() || readlinkSync(one) !== readlinkSync(other)) different.push(path)
    continue
  }
  const [a, b] = [readFileSync(one), readFileSync(other)]
  if (a.equals(b)) continue
  if (isProgram(a) && isProgram(b)) execFileSync('lipo', ['-create', one, other, '-output', join(out, path)])
  else different.push(path)
}
if (different.length) throw new Error(`not the same in the two apps: ${different.join(', ')}`)
console.log(`wrote ${out}`)
