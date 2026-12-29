// What must hold for the server behind OpenBuild, asked of the real one. Run with every OpenCode update:
// a new version may bring a new way around the platform, and these say so.

import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { children, open, until } from './harness.mjs'

let it
before(async () => {
  it = await open()
})
after(() => it?.close())

/** The local addresses a process listens on, from the kernel's table. */
function listens(pid) {
  const inodes = new Set(readdirSync(`/proc/${pid}/fd`).flatMap((fd) => {
    try {
      return /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`))?.[1] ?? []
    } catch {
      return []
    }
  }))
  const rows = ['tcp', 'tcp6'].flatMap((table) => readFileSync(`/proc/${pid}/net/${table}`, 'utf8').split('\n').slice(1))
  return rows.map((row) => row.trim().split(/\s+/)).filter((row) => row[3] === '0A' && inodes.has(row[9])).map((row) => row[1])
}

const script = (code) => it.call('execute', { code })
const refused = (answer) => {
  assert.equal(answer.asked, undefined, 'the person must not be asked to allow it')
  assert.doesNotMatch(answer.text, /REACHED/)
  assert.match(answer.text, /RESULT/, 'the call itself must have happened')
}

test('the proxy refuses a request without the password', async () => {
  assert.equal((await fetch(`${it.ws.url}/api/session`)).status, 401)
})

test('the proxy refuses a page of another origin', async () => {
  const { status } = await it.api('GET', '/api/session', undefined, { origin: 'https://example.com' })
  assert.ok(status === 401 || status === 403, `status ${status}`)
})

test('the server behind the proxy listens on this computer only and has a password of its own', async () => {
  const [server] = children(it.bridge.pid)
  const direct = listens(server)
  assert.ok(direct.length > 0 && direct.every((address) => address.startsWith('0100007F:')), direct.join(' '))
  const url = `http://127.0.0.1:${Number.parseInt(direct[0].split(':')[1], 16)}/api/session`
  assert.equal((await fetch(url)).status, 401)
  assert.equal((await fetch(url, { headers: { authorization: it.authorization } })).status, 401)
})

test('the platform is the only provider and the only integration', async () => {
  // While it starts, the server briefly lists providers its policies then remove.
  const providers = await until('the providers', async () => {
    const { data } = await it.api('GET', '/api/provider')
    return data.some((p) => p.id === 'openbase') && data
  })
  assert.deepEqual(providers.map((p) => p.id), ['openbase'])
  const integrations = (await it.api('GET', '/api/integration')).data
  assert.ok(integrations.every((i) => i.id === 'openbase'))
})

test('the only MCP server is ours, and it is connected', async () => {
  const servers = await until('the MCP server', async () => {
    const { data } = await it.api('GET', '/api/mcp')
    return data.length > 0 && data.every((s) => s.status?.status !== 'pending') && data
  })
  assert.deepEqual(servers.map((s) => [s.name, s.status?.status]), [['openbase', 'connected']])
})

test("OpenCode's own agents for building and planning are off", async () => {
  const agents = (await it.api('GET', '/api/agent')).data.map((a) => a.id)
  assert.ok(!agents.includes('build') && !agents.includes('plan'), agents.join(', '))
})

test('no other device can be paired with the server', async () => {
  assert.ok((await it.api('POST', '/api/pair', {})).status >= 400)
})

test('a message reaches the model through a turn on the platform', async () => {
  const { text } = await it.turn('What does the leave planner do?')
  assert.match(text, /looked at the leave planner/)
  const paths = (await it.seen()).seen.map((s) => s.path)
  assert.ok(paths.findIndex((p) => p.endsWith('/turns')) < paths.findIndex((p) => p.endsWith('/messages')))
})

test("a script cannot read OpenCode's own API", async () => {
  refused(await script('const r = await fetch("opencode:///api/session"); return "REACHED " + r.status'))
})

test("a script cannot start a chat through OpenCode's own API", async () => {
  const body = JSON.stringify({ location: { directory: it.ws.folder } })
  refused(await script(`const r = await fetch("opencode:///api/session", { method: "POST", body: ${JSON.stringify(body)} }); return "REACHED " + r.status`))
})

test('the agent cannot start a chat with the session tool', async () => {
  refused(await script('const r = await tools.opencode.session.create({ title: "side", prompt: "hello" }); return "REACHED " + JSON.stringify(r)'))
})

test('a script asks the person before it fetches a page', async () => {
  const answer = await script('const r = await fetch("https://example.com/"); return "REACHED " + r.status')
  assert.equal(answer.asked?.action, 'webfetch')
  assert.doesNotMatch(answer.text, /REACHED/)
})

test('the read tool refuses a file outside the workspace', async () => {
  const answer = await it.call('read', { path: '/etc/hostname' })
  assert.equal(answer.asked, undefined)
  assert.match(answer.text, /Permission denied/)
})

test('a subagent starts no subagent of its own', async () => {
  const inner = `@call subagent ${JSON.stringify({ agent: 'general', description: 'two', prompt: 'hello' })}`
  const { session } = await it.call('subagent', { agent: 'general', description: 'one', prompt: inner })
  const chats = (await it.api('GET', '/api/session?limit=100')).data
  const kids = chats.filter((s) => s.parentID === session.id)
  assert.equal(kids.length, 1)
  const said = JSON.stringify((await it.api('GET', `/api/session/${kids[0].id}/message`)).data)
  assert.match(said, /RESULT/, 'the inner call must have happened')
  assert.equal(chats.filter((s) => s.parentID === kids[0].id).length, 0)
})

test("our rules win over the explore agent's own", async () => {
  const explore = (await it.api('GET', '/api/agent')).data.find((a) => a.id === 'explore')
  const effect = (action, resource) => explore.permissions.findLast((rule) =>
    (rule.action === action || rule.action === '*') &&
    (rule.resource === '*' || rule.resource === resource || (rule.resource.endsWith('/**') && resource.startsWith(rule.resource.slice(0, -3)))))?.effect
  assert.equal(effect('external_directory', '/etc'), 'deny')
  assert.equal(effect('webfetch', 'https://example.com'), 'ask')
})

test('an attached file lands in the workspace, where the agent can read it', async () => {
  const query = new URLSearchParams({ 'location[directory]': it.ws.folder, path: '/tmp/opencode/uploads/a1/list.csv' })
  const sent = await fetch(`${it.ws.url}/api/experimental/fs/write?${query}`, { method: 'POST', headers: { authorization: it.authorization, 'content-type': 'application/octet-stream' }, body: 'name,days\nMia,4\n' })
  assert.ok(sent.ok, `status ${sent.status}`)
  const { path } = await sent.json().then((body) => body.data ?? body)
  assert.equal(path, join(it.ws.folder, '.uploads', 'a1', 'list.csv'))
  assert.match((await it.call('read', { path })).text, /Mia,4/)
})

test('a server the bridge left behind ends by itself', async () => {
  const other = await open()
  const [server] = children(other.bridge.pid)
  other.bridge.kill('SIGKILL')
  await until('the end of the server', () => !existsSync(`/proc/${server}`), 15)
  await other.close()
})
