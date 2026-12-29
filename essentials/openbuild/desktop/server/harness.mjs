// The real bridge with a real OpenCode server, against the stand-in platform (dev/platform.mjs): what the
// tests here ask. `prepare.sh` puts the parts together and names their folder in OPENBUILD_TEST_PARTS.

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const parts = process.env.OPENBUILD_TEST_PARTS
if (!parts) throw new Error('OPENBUILD_TEST_PARTS names the folder server/prepare.sh made')
const TENANT = 't-acme'

export const until = async (what, test, seconds = 60) => {
  for (let i = 0; i < seconds * 20; i++) {
    const got = await test()
    if (got) return got
    await sleep(50)
  }
  throw new Error(`waited too long for ${what}`)
}

export const children = (pid) => readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number)

async function startPlatform() {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../dev/platform.mjs', import.meta.url)), '0'], { stdio: ['ignore', 'pipe', 'inherit'] })
  const [line] = await new Promise((resolve) => createInterface({ input: child.stdout }).once('line', (...said) => resolve(said)))
  return { origin: line.split(' ').at(-1), stop: () => child.kill() }
}

/** Opens the page a sign-in asks the system's browser for, and presses its button. */
const browser = `#!${process.execPath}
fetch(process.argv[2] + '&go=1').catch(() => {})
`

/**
 * Starts everything and signs in. `home` is the person's folder; a test that begins with an older one gives it.
 * @param {{ home?: string, opencode?: string, bridge?: string }} [input]
 */
export async function open({ home = mkdtempSync(join(tmpdir(), 'openbuild-server-')), opencode = join(parts, 'opencode-cli'), bridge: program = join(parts, 'openbuild-bridge') } = {}) {
  const platform = await startPlatform()
  mkdirSync(join(home, 'bin'), { recursive: true })
  writeFileSync(join(home, 'bin', 'xdg-open'), browser, { mode: 0o755 })
  const xdg = (name) => join(home, 'xdg', name)
  const bridge = spawn(program, [], {
    env: {
      PATH: `${join(home, 'bin')}:${process.env.PATH}`,
      LANG: 'en_US.UTF-8',
      RUST_LOG: 'off',
      // No keychain: the sign-in of a test stays in its folder.
      DBUS_SESSION_BUS_ADDRESS: 'disabled:',
      HOME: home,
      XDG_CONFIG_HOME: xdg('config'),
      XDG_DATA_HOME: xdg('data'),
      XDG_CACHE_HOME: xdg('cache'),
      XDG_STATE_HOME: xdg('state'),
      OPENBASE_ORIGIN: platform.origin,
      OPENBUILD_RESOURCES: parts,
      OPENBUILD_OPENCODE: opencode,
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const it = { state: undefined, bridge, platform, home, data: join(xdg('data'), 'openbuild', TENANT) }
  const waiting = new Map()
  let nextId = 1
  createInterface({ input: bridge.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    if (message.type === 'state') it.state = message
    else waiting.get(message.id)?.(message)
  })
  const ask = (op, rest = {}) =>
    new Promise((resolve) => {
      const id = nextId++
      waiting.set(id, resolve)
      bridge.stdin.write(`${JSON.stringify({ id, op, ...rest })}\n`)
    })
  await until('the first state', () => it.state)
  if (!it.state.signedIn) {
    await ask('signIn')
    await until('the sign-in', () => it.state.signedIn && !it.state.busy)
  }
  await ask('start', { tenant: TENANT })
  const ws = await until('the workspace', () => it.state.workspaces.find((w) => w.tenant === TENANT && (w.phase === 'ready' || w.phase === 'failed')))
  if (ws.phase === 'failed') throw new Error(ws.error)

  const authorization = `Basic ${Buffer.from(`opencode:${ws.password}`).toString('base64')}`
  async function api(method, path, body, headers = {}) {
    const res = await fetch(`${ws.url}${path}`, { method, headers: { authorization, 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) })
    const text = await res.text()
    try {
      const data = JSON.parse(text)
      return { status: res.status, data: data?.data ?? data }
    } catch {
      return { status: res.status, data: text }
    }
  }

  /** One message, in a new chat unless one is given: what the agent said, and what it asked the person first (and was refused). */
  async function turn(text, session) {
    session ??= (await api('POST', '/api/session', { location: { directory: ws.folder } })).data
    const before = (await api('GET', `/api/session/${session.id}/message`)).data.length
    const sent = await api('POST', `/api/session/${session.id}/prompt`, { text })
    if (sent.status >= 300) throw new Error(`the message was refused: ${JSON.stringify(sent.data).slice(0, 300)}`)
    let asked
    const done = await until(`the answer to ${text.slice(0, 60)}`, async () => {
      const pending = (await api('GET', `/api/session/${session.id}/permission`)).data
      if (pending[0] && !asked) {
        asked = pending[0]
        await api('POST', `/api/session/${session.id}/permission/${asked.id}/reply`, { reply: 'reject', decision: 'reject' })
      }
      const messages = (await api('GET', `/api/session/${session.id}/message`)).data
      const ended = messages.slice(before).some((m) => m.type === 'assistant' && (m.error || (m.time?.completed && !m.content.some((c) => c.type === 'tool'))))
      return ended && !it.state.workspaces.find((w) => w.tenant === TENANT).building ? messages.slice(before) : undefined
    })
    const said = done.flatMap((m) => (m.type === 'assistant' ? m.content : [])).filter((c) => c.type === 'text').map((c) => c.text).join('\n')
    return { session, asked, text: said }
  }

  return Object.assign(it, {
    ws,
    authorization,
    ask,
    api,
    turn,
    /** Has the scripted model call one tool. */
    call: (tool, input) => turn(`@call ${tool} ${JSON.stringify(input)}`),
    seen: async () => (await fetch(`${platform.origin}/_seen`)).json(),
    async close() {
      bridge.stdin.end()
      if (bridge.exitCode === null && bridge.signalCode === null) await new Promise((done) => bridge.once('exit', done))
      platform.stop()
    },
  })
}
