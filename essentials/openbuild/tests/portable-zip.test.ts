import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
const pack = join(import.meta.dirname, '../desktop/portable-zip.py')
// The store runs app tests in a Node-only image. Desktop builders and CI have Python.
const { error } = spawnSync(python, ['--version'])
const missingPython = error && 'code' in error && error.code === 'ENOENT'

it.skipIf(missingPython)('keeps the executable at the ZIP root and uses forward slashes for nested files', ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'openbuild-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'win-unpacked')
  const zip = join(dir, 'portable.zip')
  mkdirSync(join(source, 'locales'), { recursive: true })
  writeFileSync(join(source, 'openbuild.exe'), 'program')
  writeFileSync(join(source, 'locales', 'af.pak'), 'locale')

  execFileSync(python, [pack, source, zip])
  // ZipInfo.filename can normalize separators on Windows. Inspect the stored names.
  const list = 'import sys, zipfile; print(*[f.orig_filename for f in zipfile.ZipFile(sys.argv[1]).infolist()], sep="\\n")'
  const names = execFileSync(python, ['-c', list, zip], { encoding: 'utf8' }).trim().split(/\r?\n/)
  expect(names.sort()).toEqual(['locales/af.pak', 'openbuild.exe'])
})

it.skipIf(missingPython)('refuses to follow directory links into files outside the package', ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'openbuild-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'win-unpacked')
  mkdirSync(source)
  mkdirSync(join(dir, 'outside'))
  symlinkSync(join(dir, 'outside'), join(source, 'link'), 'junction')

  expect(() => execFileSync(python, [pack, source, join(dir, 'portable.zip')], { stdio: 'pipe' }))
    .toThrow('Unexpected link')
})
