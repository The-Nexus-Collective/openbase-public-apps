#!/usr/bin/env node
import { writeFile } from 'node:fs/promises'

const api = 'https://passkeys-api.2fa.directory/v1/supported.json'
const target = new URL('./engine/src/passkey_sites.json', import.meta.url)

const response = await fetch(api)
if (!response.ok) throw new Error(`${api} answered ${response.status}`)
const entries = await response.json()
const domains = [...new Set(Object.keys(entries).map((domain) => domain.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean))].sort()
if (domains.length < 100) throw new Error(`${api} listed only ${domains.length} sites`)

const list = {
  source: 'Passkeys Directory, https://passkeys.2fa.directory',
  data: api,
  license: 'CC BY 4.0, https://creativecommons.org/licenses/by/4.0/',
  retrieved: new Date().toISOString().slice(0, 10),
  domains,
}
await writeFile(target, `${JSON.stringify(list, null, 2)}\n`)
console.log(`${domains.length} sites in ${target.pathname}`)
