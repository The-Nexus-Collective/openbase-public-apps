// A release build without the store: hands OpenBase.one's build machine (scripts/desktop/runner.ts) this folder's last
// commit as the platform would, and keeps the package it uploads.
//
//   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> node dev/release.mjs <target> <version> <out-dir>

import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join } from 'node:path'

const [target, version, out] = process.argv.slice(2)
const sdk = process.env.OPENBASE_DESKTOP_SDK
if (!target || !version || !out || !sdk) throw new Error('usage: OPENBASE_DESKTOP_SDK=<sdk> release.mjs <target> <version> <out-dir>')
mkdirSync(out, { recursive: true })

const app = join(import.meta.dirname, '../..')
const git = (...args) => execFileSync('git', ['-C', app, '-c', 'core.autocrlf=false', ...args], { maxBuffer: 512 * 1024 * 1024 })
const manifest = readFileSync(join(app, 'openbase.app.ts'), 'utf8')
const pinned = (name) => new RegExp(`^ *${name}: '(.*?)',`, 'm').exec(manifest)[1]
let job = { id: randomUUID(), target, stem: 'openbuild', name: 'OpenBuild', version, bundle: 'one.openbase.openbuild', upstream: { repo: pinned('repo'), tag: pinned('tag') } }
let failure = 'the build machine took no build'

async function answer(req) {
  const url = new URL(req.url, 'http://localhost')
  const path = url.pathname.replace(/^\/desktop-runner/, '')
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks)
  if (path === '/claim') {
    const taken = job
    job = null
    return { job: taken }
  }
  if (path.endsWith('/source')) return git('archive', '--format=tar.gz', 'HEAD')
  if (path.endsWith('/fail')) {
    failure = JSON.parse(body.toString()).error
    return {}
  }
  const file = join(out, basename(url.searchParams.get('name') ?? 'package'))
  if (path.endsWith('/parts/done')) {
    failure = ''
    return { sha256: createHash('sha256').update(readFileSync(file)).digest('hex') }
  }
  if (path.endsWith('/parts')) {
    writeFileSync(file, '')
    return { uploadId: 'rehearsal' }
  }
  if (path.endsWith('/package')) {
    writeFileSync(file, body)
    failure = ''
    return { sha256: createHash('sha256').update(body).digest('hex') }
  }
  if (/\/parts\/\d+$/.test(path)) {
    appendFileSync(file, body)
    return { tag: createHash('md5').update(body).digest('hex') }
  }
  throw new Error(`the platform has no ${path}`)
}

const server = createServer((req, res) =>
  answer(req).then(
    (said) => res.end(Buffer.isBuffer(said) ? said : JSON.stringify(said)),
    (error) => res.writeHead(500).end(`${error}`),
  ),
)
await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
const runner = spawn('npx', ['-y', 'tsx', `"${join(sdk, '../scripts/desktop/runner.ts')}"`, '--once', '--targets', target, '--name', 'rehearsal'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, OPENBASE_PLATFORM: `http://127.0.0.1:${server.address().port}`, DESKTOP_RUNNER_KEY: randomBytes(24).toString('hex') },
})
const code = await new Promise((ended) => runner.on('exit', ended))
server.close()
if (code || failure) {
  console.error(failure.slice(-2000))
  process.exit(1)
}
