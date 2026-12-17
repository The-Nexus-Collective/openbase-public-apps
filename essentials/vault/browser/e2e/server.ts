import { createServer, type IncomingMessage, type Server } from 'node:http'
import { fakePlatform, type Platform } from '../fixtures/platform'

export const PORT = Number(process.env.VAULT_TEST_PORT ?? 4791)
export const SECOND_WORKSPACE = { slug: 'bridge', appSlug: 'vault-3', name: 'Bridge Workspace With A Long Name That Wraps In The Prompt' }
export const ORIGIN = `http://localhost:${PORT}`

async function toRequest(incoming: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = []
  for await (const chunk of incoming) chunks.push(chunk as Buffer)
  const headers = new Headers()
  for (const [k, v] of Object.entries(incoming.headers)) if (typeof v === 'string') headers.set(k, v)
  const body = chunks.length ? Buffer.concat(chunks) : undefined
  return new Request(new URL(incoming.url ?? '/', ORIGIN), { method: incoming.method, headers, ...(body ? { body } : {}) })
}

export async function start(locale: string | null = null, extraItems = 0, siteUrl = `${ORIGIN}/login`, twoWorkspaces = false, secondSiteUrl = '') {
  const platform = await fakePlatform({ origin: ORIGIN, siteUrl, locale, extraItems })
  const secondPlatform = twoWorkspaces ? await fakePlatform({ origin: ORIGIN, siteUrl: secondSiteUrl || siteUrl, locale, workspace: SECOND_WORKSPACE }) : null
  let nextConnection = platform
  function selectSecondWorkspace() {
    if (!secondPlatform) throw new Error('Second workspace fixture not enabled')
    nextConnection = secondPlatform
  }
  const server = createServer((incoming, outgoing) => {
    toRequest(incoming)
      .then((request) => {
        const path = new URL(request.url).pathname
        const remote = secondPlatform && (path === '/api/apps/vault-3/session' || path.startsWith('/_app/vault-3--bridge--live/'))
          ? secondPlatform
          : path === '/connect/app' || path === '/api/mcp/oauth/token' ? nextConnection : platform
        return remote.handle(request)
      })
      .then(async (response) => {
        outgoing.writeHead(response.status, Object.fromEntries(response.headers))
        outgoing.end(Buffer.from(await response.arrayBuffer()))
      })
      .catch(() => {
        outgoing.writeHead(500)
        outgoing.end()
      })
  })
  await new Promise<void>((resolve) => server.listen(PORT, resolve))
  return { platform, server, secondPlatform, selectSecondWorkspace }
}
