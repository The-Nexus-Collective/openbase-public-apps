import { createServer, type IncomingMessage, type Server } from 'node:http'
import { fakePlatform, type Platform } from '../fixtures/platform'

export const PORT = 4791
export const ORIGIN = `http://localhost:${PORT}`

async function toRequest(incoming: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = []
  for await (const chunk of incoming) chunks.push(chunk as Buffer)
  const headers = new Headers()
  for (const [k, v] of Object.entries(incoming.headers)) if (typeof v === 'string') headers.set(k, v)
  const body = chunks.length ? Buffer.concat(chunks) : undefined
  return new Request(new URL(incoming.url ?? '/', ORIGIN), { method: incoming.method, headers, ...(body ? { body } : {}) })
}

export async function start(locale: string | null = null, extraItems = 0, siteUrl = `${ORIGIN}/login`): Promise<{ platform: Platform; server: Server }> {
  const platform = await fakePlatform({ origin: ORIGIN, siteUrl, locale, extraItems })
  const server = createServer((incoming, outgoing) => {
    toRequest(incoming)
      .then((request) => platform.handle(request))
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
  return { platform, server }
}
