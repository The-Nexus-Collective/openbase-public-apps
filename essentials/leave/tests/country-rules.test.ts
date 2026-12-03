import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

const member = createTestClient(app, { as: 'member' })

describe('country rules', () => {
  it('[S2] a legal entity in a country without a pack, or without a country, is told that no country rules apply', async () => {
    expect(await member.action('countryRules', { country: 'FR' })).toMatchObject({ state: 'no-rules', country: null })
    expect(await member.action('countryRules', {})).toMatchObject({ state: 'no-country' })
  })
})
