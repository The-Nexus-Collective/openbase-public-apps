import { writeFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { OWNER } from '../fixtures/platform'
import { harness, inProcess } from './harness'

it('measures search and passkey lookup on 5,000 synthetic items', async () => {
  const { keyring, connections, clock, platform } = await harness({ extraItems: 4996 })
  await connections.connect()
  await keyring.unlock(OWNER.password, inProcess)
  const listStarted = performance.now()
  expect((await keyring.list(null)).entries).toHaveLength(5000)
  const listMs = performance.now() - listStarted
  const reads = vi.spyOn(keyring, 'contents')
  const samples: number[] = []
  for (let i = 0; i < 5; i++) {
    const started = performance.now()
    expect(await keyring.search('benchmark needle', 'en')).toHaveLength(1)
    samples.push(performance.now() - started)
  }
  expect(reads).not.toHaveBeenCalled()
  clock.now += 60_000
  const scanCalls = () => platform.calls.filter(({ path }) => path.endsWith('/actions/listVaults') || path.endsWith('/actions/listItems')).length
  const calls = scanCalls()
  const passkeysStarted = performance.now()
  expect(await keyring.passkeys('example.com', false)).toEqual([])
  expect(scanCalls() - calls).toBe(0)
  const metrics = JSON.stringify({ items: 5000, listMs: Math.round(listMs), medianSearchMs: Math.round(samples.sort((a, b) => a - b)[2]!),
    passkeyLookupMs: Math.round(performance.now() - passkeysStarted), extraPasskeyScanCalls: scanCalls() - calls })
  const output = process.env.VAULT_BENCHMARK_OUTPUT
  if (output) writeFileSync(output, metrics)
}, 30_000)
