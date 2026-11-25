import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from '@simplewebauthn/server'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const page = readFileSync(here('./page.html'))
const library = readFileSync(here('../node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js'))

type Site = { challenge?: string; credentials: WebAuthnCredential[]; aaguid?: string }

async function body(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function start(): Promise<{ port: number; server: Server }> {
  const sites = new Map<string, Site>()
  const server = createServer((request, response) => {
    const host = request.headers.host ?? ''
    const rpID = host.split(':')[0] ?? ''
    const origin = `http://${host}`
    const site = sites.get(rpID) ?? { credentials: [] }
    sites.set(rpID, site)
    const json = (value: unknown) => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    const handle = async () => {
      const path = new URL(request.url ?? '/', origin).pathname
      if (path === '/' || path === '/frame') {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end(page)
      } else if (path === '/simplewebauthn.js') {
        response.writeHead(200, { 'content-type': 'text/javascript' })
        response.end(library)
      } else if (path === '/register/options') {
        const options = await generateRegistrationOptions({
          rpName: 'Probe test',
          rpID,
          userName: 'alice',
          attestationType: 'none',
          excludeCredentials: site.credentials.map((c) => ({ id: c.id })),
          authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
        })
        site.challenge = options.challenge
        json(options)
      } else if (path === '/register/verify') {
        const verified = await verifyRegistrationResponse({
          response: (await body(request)) as Parameters<typeof verifyRegistrationResponse>[0]['response'],
          expectedChallenge: site.challenge ?? '',
          expectedOrigin: origin,
          expectedRPID: rpID,
        })
        if (verified.registrationInfo) {
          site.credentials.push(verified.registrationInfo.credential)
          site.aaguid = verified.registrationInfo.aaguid
        }
        json({ verified: verified.verified, aaguid: site.aaguid })
      } else if (path === '/login/options') {
        const options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' })
        site.challenge = options.challenge
        json(options)
      } else if (path === '/login/verify') {
        const answer = (await body(request)) as Parameters<typeof verifyAuthenticationResponse>[0]['response']
        const credential = site.credentials.find((c) => c.id === answer.id)
        if (!credential) return json({ verified: false, error: 'unknown credential' })
        const verified = await verifyAuthenticationResponse({
          response: answer,
          expectedChallenge: site.challenge ?? '',
          expectedOrigin: origin,
          expectedRPID: rpID,
          expectedTopOrigin: rpID === 'localhost' ? undefined : `http://localhost:${(server.address() as AddressInfo).port}`,
          credential,
        })
        json({ verified: verified.verified })
      } else {
        response.writeHead(404)
        response.end()
      }
    }
    handle().catch((e: unknown) => json({ verified: false, error: e instanceof Error ? e.message : String(e) }))
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  return { port: (server.address() as AddressInfo).port, server }
}
