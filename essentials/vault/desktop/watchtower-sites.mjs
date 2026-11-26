#!/usr/bin/env node
import { writeFile } from 'node:fs/promises'

const target = new URL('../src/watchtower-sites.json', import.meta.url)
const retrieved = new Date().toISOString().slice(0, 10)
const domain = (text) => text.trim().toLowerCase().replace(/\.$/, '')

async function load(api, least) {
  const response = await fetch(api)
  if (!response.ok) throw new Error(`${api} answered ${response.status}`)
  const entries = await response.json()
  if (Object.keys(entries).length < least) throw new Error(`${api} listed only ${Object.keys(entries).length} sites`)
  return entries
}

const suffixList = 'https://publicsuffix.org/list/public_suffix_list.dat'
const suffixText = await (await fetch(suffixList)).text()
const rules = new Set(suffixText.split('\n').map((line) => line.trim().split(/\s/)[0]).filter((line) => line && !line.startsWith('//')))
if (rules.size < 1000) throw new Error(`${suffixList} listed only ${rules.size} rules`)
function registrable(host) {
  const labels = host.split('.')
  for (let i = 0; i < labels.length; i++) {
    const rest = labels.slice(i).join('.')
    if (rules.has(`!${rest}`)) return rest
    if (rules.has(rest) || rules.has(['*', ...labels.slice(i + 1)].join('.'))) return i > 0 ? labels.slice(i - 1).join('.') : null
  }
  return labels.length > 1 ? labels.slice(-2).join('.') : null
}
const widened = (names) => [...new Set([...names, ...names.map(registrable).filter(Boolean)])].sort()

const passkeysApi = 'https://passkeys-api.2fa.directory/v1/supported.json'
const passkeys = await load(passkeysApi, 100)
const twoFactorApi = 'https://api.2fa.directory/v4/totp.json'
const twoFactor = await load(twoFactorApi, 500)
const setup = (url) => (typeof url === 'string' && /^https:\/\/[^\s"]+$/.test(url) ? url : '')

const list = {
  passkeys: {
    source: 'Passkeys Directory, https://passkeys.2fa.directory',
    data: passkeysApi,
    license: 'CC BY 4.0, https://creativecommons.org/licenses/by/4.0/',
    retrieved,
    domains: widened(Object.keys(passkeys).map(domain).filter(Boolean)),
  },
  twoFactor: {
    source: '2FA Directory, https://2fa.directory',
    data: twoFactorApi,
    license: 'MIT, https://github.com/2factorauth/twofactorauth/blob/master/LICENSE.md',
    notice: 'Copyright © 2021 2factorauth and Contributors. Copyright (c) 2014-2020 Josh Davis. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
    retrieved,
    sites: Object.fromEntries(widened(Object.keys(twoFactor).map(domain).filter(Boolean)).map((name) => [name, setup((twoFactor[name] ?? twoFactor[Object.keys(twoFactor).find((other) => registrable(domain(other)) === name)])?.documentation)])),
  },
}
await writeFile(target, `${JSON.stringify(list, null, 1)}\n`)
console.log(`${list.passkeys.domains.length} passkey sites and ${Object.keys(list.twoFactor.sites).length} two-factor sites in ${target.pathname}`)
