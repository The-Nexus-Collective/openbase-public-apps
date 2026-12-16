// Run with the packaged Node. The empty website template goes through the same
// checkout and npm install as a new app, without needing a registry or a workspace.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const bundle = resolve(process.argv[2])
const { cloneAppFolder } = await import(pathToFileURL(join(bundle, 'cli', 'dist', 'commands.js')).href)
const dir = mkdtempSync(join(tmpdir(), 'OpenBuild setup '))
try {
  process.env.PATH = [join(bundle, 'node'), join(bundle, 'git', 'cmd'), process.env.PATH].join(delimiter)
  process.env.npm_config_offline = 'true'
  const repo = join(dir, 'empty.git')
  const root = join(dir, 'clone')
  execFileSync('git', ['init', '--quiet', '--bare', repo])
  const url = 'https://setup.invalid'
  const app = { name: 'Example', slug: 'example', kind: 'site', gitUrl: pathToFileURL(repo).href }
  globalThis.fetch = async (target) => {
    if (target === url + '/v1/whoami') return Response.json({ tenant: { slug: 'workspace' } })
    assert.equal(target, url + '/v1/apps/example')
    return Response.json({ app })
  }
  await cloneAppFolder({ url, tenantSlug: 'workspace', key: 'offline' }, app.slug, { root, install: true }, { quiet: true, log: console.log })
  assert.equal(JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).name, app.slug)
  assert.equal(JSON.parse(readFileSync(join(root, 'openbase.json'), 'utf8')).app, app.slug)
  console.log('OpenBuild checked out an empty repository and installed its dependencies.')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
