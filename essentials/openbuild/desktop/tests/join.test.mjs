import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../join.mjs', import.meta.url))
const program = (arch) => Buffer.concat([Buffer.from('cffaedfe', 'hex'), Buffer.from(arch)])

/** Two apps with one program each, and a `lipo` that writes both halves one after the other. */
function apps() {
  const dir = mkdtempSync(join(tmpdir(), 'openbuild-join-'))
  for (const arch of ['x64', 'arm64']) {
    mkdirSync(join(dir, arch, '_CodeSignature'), { recursive: true })
    writeFileSync(join(dir, arch, 'program'), program(arch))
    writeFileSync(join(dir, arch, 'words'), 'the same')
    writeFileSync(join(dir, arch, '_CodeSignature', arch), arch)
    symlinkSync('program', join(dir, arch, 'link'))
  }
  writeFileSync(join(dir, 'lipo'), '#!/bin/sh\ncat "$2" "$3" > "$5"\n')
  chmodSync(join(dir, 'lipo'), 0o755)
  const run = () =>
    execFileSync(process.execPath, [script, join(dir, 'x64'), join(dir, 'arm64'), join(dir, 'out')], {
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
      stdio: 'pipe',
    })
  return { dir, run }
}

test('programs of the two apps are joined, and the rest is taken over', () => {
  const { dir, run } = apps()
  run()
  assert.deepEqual(readFileSync(join(dir, 'out', 'program')), Buffer.concat([program('x64'), program('arm64')]))
  assert.deepEqual(readFileSync(join(dir, 'out', 'link')), readFileSync(join(dir, 'out', 'program')))
  assert.equal(readFileSync(join(dir, 'out', 'words'), 'utf8'), 'the same')
})

test('a file that only one of the apps has stops the build', () => {
  const { dir, run } = apps()
  writeFileSync(join(dir, 'x64', 'extra'), '')
  assert.throws(run, /only in one of the two apps: extra/)
})

test('a file that differs and is no program stops the build', () => {
  const { dir, run } = apps()
  writeFileSync(join(dir, 'x64', 'words'), 'other')
  assert.throws(run, /not the same in the two apps: words/)
})
