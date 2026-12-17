import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { base64urlnopad } from '@scure/base'
import { accessKeyBytes, createAccessKey, VaultCryptoError, VaultKey } from '../../src/crypto/vault'
import { cliToken, openCliKey, sealCliKey } from '../../src/crypto/cli-keys'
import { cliKeyExpiry, MAX_CLI_KEY_DAYS, MAX_CLI_KEY_VAULTS } from '../../src/cli-keys'

const CLI_KEY = '7c4c4a1e-9f3a-4c6e-b6a1-2f5d0f0a51c9'
const OTHER_CLI_KEY = '0f2a6f3c-1f2b-4c3d-9e4f-5a6b7c8d9e0f'
const cleanup: Array<{ lock(): void }> = []
let personal: VaultKey
let team: VaultKey
let access: { bytes: Uint8Array; token: string }

beforeAll(async () => {
  personal = await VaultKey.create('11111111-1111-4111-8111-111111111111')
  team = await VaultKey.create('22222222-2222-4222-8222-222222222222', 3)
  cleanup.push(personal, team)
  access = await createAccessKey()
})
afterAll(() => cleanup.forEach((secret) => secret.lock()))

describe('access keys for the command-line tool', () => {
  it('is a 32-byte key that survives the round trip through its text form', () => {
    expect(access.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(accessKeyBytes(access.token)).toEqual(access.bytes)
    expect(() => accessKeyBytes('too-short')).toThrow(VaultCryptoError)
  })

  it('carries the vaults it was given, and nothing else', () => {
    const sealed = sealCliKey(CLI_KEY, access.bytes, [{ id: 'record-a', key: personal }, { id: 'record-b', key: team }])
    expect(sealed.map((vault) => vault.id)).toEqual(['record-a', 'record-b'])
    expect(sealed.map((vault) => vault.keyVersion)).toEqual([1, 3])
    expect(JSON.stringify(sealed)).not.toContain(access.token)
    const opened = openCliKey(CLI_KEY, access.bytes, sealed)
    cleanup.push(...opened.map((vault) => vault.key))
    expect(opened[0]!.key.equals(personal)).toBe(true)
    expect(opened[1]!.key.equals(team)).toBe(true)
  })

  it('opens for nobody else: another access key, another key id or another version', async () => {
    const sealed = sealCliKey(CLI_KEY, access.bytes, [{ id: 'record-a', key: personal }])
    const stranger = await createAccessKey()
    expect(() => openCliKey(CLI_KEY, stranger.bytes, sealed)).toThrow(VaultCryptoError)
    expect(() => openCliKey(OTHER_CLI_KEY, access.bytes, sealed)).toThrow(VaultCryptoError)
    expect(() => openCliKey(CLI_KEY, access.bytes, [{ ...sealed[0]!, keyVersion: 2 }])).toThrow(VaultCryptoError)
    expect(() => openCliKey(CLI_KEY, access.bytes, [{ ...sealed[0]!, keyId: team.vaultId }])).toThrow(VaultCryptoError)
  })

  it('refuses an access key with no vaults or more than the limit', () => {
    expect(() => sealCliKey(CLI_KEY, access.bytes, [])).toThrow(/1 to 20 vaults/)
    const many = Array.from({ length: MAX_CLI_KEY_VAULTS + 1 }, () => ({ id: 'record-a', key: personal }))
    expect(() => sealCliKey(CLI_KEY, access.bytes, many)).toThrow(/1 to 20 vaults/)
  })

  it('packs the key id and the access key into the one value a run is given', () => {
    const token = cliToken(CLI_KEY, access.token)
    expect(token).toMatch(/^obv_[A-Za-z0-9_-]+$/)
    expect(JSON.parse(new TextDecoder().decode(base64urlnopad.decode(token.slice(4))))).toEqual({ v: 1, key: CLI_KEY, secret: access.token })
  })

  it('refuses a key of the wrong length', () => {
    expect(() => personal.sealUnder(new Uint8Array(16), CLI_KEY)).toThrow(VaultCryptoError)
  })

  it('expires between a day and a year ahead', () => {
    const now = Date.parse('2026-12-17T10:00:00.000Z')
    expect(cliKeyExpiry(90, now)).toBe('2027-03-17T10:00:00.000Z')
    expect(cliKeyExpiry(MAX_CLI_KEY_DAYS, now)).toBe('2027-12-17T10:00:00.000Z')
    for (const days of [0, -1, 1.5, MAX_CLI_KEY_DAYS + 1]) expect(() => cliKeyExpiry(days, now)).toThrow(/1 to 365 days/)
  })
})
