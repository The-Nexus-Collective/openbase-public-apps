// A stand-in for OpenBase.one, on this computer only: enough of the platform for OpenBuild's bridge
// to sign in, list workspaces, take a turn and reach a model. No account, no secret, no network.
//
//   node dev/platform.mjs [port]
//
// The model is scripted. A message that holds a line `@call <tool> <json>` makes the agent call that
// tool with that input and answer with what came back, so a check can ask for exactly one tool.
// Every other message gets a short answer.

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'

import { answerWorkspace, createWorkspaces, openAsk } from './workspace.mjs'

const port = Number(process.argv[2] ?? 4600)
let origin = `http://127.0.0.1:${port}`

const workspaces = [
  { tenantId: 't-acme', slug: 'acme', name: 'Acme Studio' },
  { tenantId: 't-harbour', slug: 'harbour', name: 'Harbour Club' },
]
let known

const WORD_MS = Number(process.env.STANDIN_WORD_MS ?? 20)
const codes = new Map()
const turns = new Map()
/** What a check reads back: every request, without headers or bodies. */
const seen = []

/** The token names its workspace, so a sign-in outlives a restart of the stand-in. */
const issue = (tenantId) => `standin.${tenantId}.${randomBytes(12).toString('hex')}`

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const page = (res, title, body) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;color:#1c2024;background:#f9f9fb}header{padding:18px 28px;background:#fff;border-bottom:1px solid #e0e1e6;font-weight:600}
main{padding:28px;max-width:720px}article{background:#fff;border:1px solid #e0e1e6;border-radius:12px;padding:16px 20px;margin:12px 0;display:flex;justify-content:space-between}
button{font:inherit;padding:8px 16px;border-radius:8px;border:0;background:#1c2024;color:#fff}</style><body>${body}</body></html>`)
}

const read = async (req) => {
  const parts = []
  for await (const part of req) parts.push(part)
  return Buffer.concat(parts).toString('utf8')
}

const textOf = (content) =>
  typeof content === 'string' ? content : (content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n')

/** What the scripted model does next, from the conversation OpenCode sent. */
function next(body) {
  const last = body.messages?.at(-1)
  const result = Array.isArray(last?.content) ? last.content.find((c) => c.type === 'tool_result') : undefined
  if (result) return { text: `RESULT ${textOf(result.content)}`.slice(0, 6000) }
  // OpenCode names a chat with a request of its own, without tools.
  if (!body.tools?.length) return { text: 'Leave planner colours', wait: server.naming ?? 0 }
  const call = /@call (\S+) (\{.*\})/s.exec(textOf(last?.content))
  if (call) return { tool: call[1], input: JSON.parse(call[2]) }
  return {
    text: 'I looked at the leave planner. Approved days are now green and open requests are yellow, so everyone sees at a glance who is away.\n\nOpen the preview to check it. If you like it, publish it with the button above the chat.',
  }
}

async function answer(res, body) {
  const what = next(body)
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  await sleep(what.wait ?? 0)
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  send({ type: 'message_start', message: { id: `msg_${randomBytes(6).toString('hex')}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1200, output_tokens: 1 } } })
  if (what.tool) {
    send({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_${randomBytes(6).toString('hex')}`, name: what.tool, input: {} } })
    send({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(what.input) } })
  } else {
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    for (const word of what.text.match(/\S+\s*|\s+/g) ?? []) {
      // A model takes its time, and what waits for it or overtakes it shows only then.
      await sleep(WORD_MS)
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } })
    }
  }
  send({ type: 'content_block_stop', index: 0 })
  send({ type: 'message_delta', delta: { stop_reason: what.tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 60 } })
  send({ type: 'message_stop' })
  res.end()
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', origin)
  const path = url.pathname
  seen.push({ method: req.method, path })
  // How long the model thinks about the name of a chat: /_naming?ms=3000
  if (path === '/_naming') return json(res, 200, { ms: (server.naming = Number(url.searchParams.get('ms'))) })
  // The person changes the language of their account: /_locale?to=de
  if (path === '/_locale') return json(res, 200, { locale: (server.locale = url.searchParams.get('to')) })
  // What a chat that starts after this has changed: /_changed?part=website
  if (path === '/_changed') return json(res, 200, { part: (server.changed = url.searchParams.get('part')) })
  if (path === '/_seen') return json(res, 200, { seen, tools: server.tools ?? [], models: [...new Set(server.models ?? [])], heard: server.heard ?? null, request: server.request ?? null })

  // The browser's side of the sign-in, with the PKCE exchange of the real one.
  if (path === '/api/auth/mobile-handoff/start') {
    const back = new URL(url.searchParams.get('redirect_uri') ?? '')
    if (back.hostname !== '127.0.0.1') return json(res, 400, { error: 'redirect' })
    if (!url.searchParams.has('go')) {
      url.searchParams.set('go', '1')
      return page(res, 'Sign in', `<header>OpenBase.one (stand-in)</header><main><p>Sign in to OpenBuild as Mia Example?</p><a href="${url.pathname}${url.search.replaceAll('&', '&amp;')}"><button>Continue</button></a></main>`)
    }
    const code = randomBytes(12).toString('hex')
    codes.set(code, url.searchParams.get('code_challenge'))
    back.searchParams.set('code', code)
    res.writeHead(302, { location: back.toString() })
    return res.end()
  }
  if (path === '/api/auth/mobile-handoff/token') {
    const { code, code_verifier: verifier } = JSON.parse(await read(req))
    const challenge = codes.get(code)
    codes.delete(code)
    if (!challenge || createHash('sha256').update(verifier).digest('base64url') !== challenge) return json(res, 400, { error: 'code' })
    return json(res, 200, { token: issue('t-acme') })
  }
  if (/^\/(preview|live|apps)\//.test(path)) {
    const name = path.split('/')[2]
    return page(res, name, `<header>${name === 'website' ? 'Company website' : 'Leave planner'}</header><main><h1>${name === 'website' ? 'Welcome to Acme Studio' : 'Who is away in January'}</h1><article><span>Jonas</span><b style="color:#218358">4 to 8 January</b></article><article><span>Lea</span><b style="color:#ab6400">18 to 22 January</b></article><button>Request leave</button></main>`)
  }

  if (path === '/api/build-llm/v1/messages') {
    const turn = turns.get(req.headers['x-api-key'])
    if (!turn) return json(res, 401, { error: 'model token' })
    const body = JSON.parse(await read(req))
    server.models = [...(server.models ?? []), body.model]
    if (body.tools?.length) {
      server.tools = body.tools.map((t) => t.name)
      server.request = { tools: body.tools, system: body.system }
    }
    return answer(res, body)
  }

  if (path === '/v1/build-bundle/asks') return json(res, 200, openAsk(known['t-acme']))
  if (path.startsWith('/v1/build-bundle/asks/')) return json(res, 200, known['t-acme'].asks.get(path.split('/').at(-1)) ?? {})

  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
  const tenant = /^standin\.([^.]+)\./.exec(token ?? '')?.[1]
  if (!known[tenant]) return json(res, 401, { error: 'signed out' })
  if (path === '/api/auth/mobile-workspaces') {
    if (req.method === 'POST') {
      const { tenantId } = JSON.parse(await read(req))
      return json(res, 200, { token: issue(tenantId), signInId: 'standin' })
    }
    return json(res, 200, { workspaces: workspaces.map((w) => ({ ...w, current: w.tenantId === tenant })), person: { name: 'Mia Example', email: 'mia@example.com' }, signInId: 'standin' })
  }
  if (path === '/api/openbuild/turns') {
    const id = randomBytes(6).toString('hex')
    const modelToken = `standin-model-${id}`
    turns.set(modelToken, { id, tenant })
    const slug = workspaces.find((w) => w.tenantId === tenant)?.slug
    const { chat } = JSON.parse(await read(req))
    // Whatever the message says, the chat has changed the leave planner, or what /_changed names.
    const { chats, parts } = known[tenant]
    const { slug: part, name, kind } = parts.find((one) => one.slug === server.changed) ?? parts[0]
    if (!chats.some((one) => one.key === chat)) chats.push({ key: chat, id: randomUUID(), parts: [{ slug: part, name, kind, changed: true }] })
    return json(res, 200, {
      session: { id: `s-${id}`, model: 'claude-opus-5-6', smallModel: 'claude-haiku-5-5' },
      app: null, bundle: { id: 'new', name: 'New chat', parts: [] }, tenant: { slug }, turn: { id, generation: 1, seq: 1 },
      sessionKey: `standin-session-${id}`, modelToken, platformUrl: origin, leaseSeconds: 120,
    })
  }
  if (/^\/api\/openbuild\/turns\/[^/]+\/heartbeat$/.test(path)) return json(res, 200, { cancel: false })
  if (/^\/api\/openbuild\/turns\/[^/]+\/complete$/.test(path)) return json(res, 200, {})
  if (path === '/api/me/locale') return json(res, 200, { locale: server.locale ?? 'en', language: server.locale ?? 'en' })
  if (path === '/api/transcribe') {
    if (req.method === 'GET') return json(res, 200, { available: true })
    const form = await new Response(req, { headers: req.headers }).formData()
    const audio = Buffer.from(await form.get('audio').arrayBuffer())
    if (audio.subarray(0, 4).toString() !== 'RIFF') return json(res, 400, { error: 'not a WAV file' })
    server.heard = { type: form.get('audio').type, bytes: audio.length, durationMs: Number(form.get('durationMs')), language: form.get('language') }
    return json(res, 200, { text: 'Add a field for the reason' })
  }
  const given = await read(req)
  const said = answerWorkspace(known[tenant], { method: req.method, path, body: given ? JSON.parse(given) : null, origin })
  if (!said) return json(res, 404, { error: 'not in the stand-in' })
  if (!said.png) return json(res, 200, said)
  res.writeHead(200, { 'content-type': 'image/png' })
  return res.end(said.png)
})

// Port 0 takes a free one, for tests that run beside each other.
server.listen(port, '127.0.0.1', () => {
  origin = `http://127.0.0.1:${server.address().port}`
  known = createWorkspaces(origin)
  console.log(`stand-in platform on ${origin}`)
})
