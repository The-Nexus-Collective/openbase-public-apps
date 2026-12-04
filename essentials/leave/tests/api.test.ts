import { describe, expect, it } from 'vitest'
import worker from '../server/index'

const API = ['account', 'absentOn', 'absentDays', 'countryRules', 'requestAbsence', 'withdrawAbsence', 'decideAbsence', 'cancelAbsence', 'listTypes', 'adjustAccount', 'monthExport', 'findings', 'exitFigures', 'markCertificate', 'payrollMonth', 'payrollExit', 'payrollBalance']

describe('the API (section 13)', () => {
  it('offers the actions other programs need with a key, which runs as the key’s person', () => {
    const contracts = (worker as unknown as { __openbaseManifest: { actionContracts: Record<string, { api?: boolean }> } }).__openbaseManifest.actionContracts
    for (const name of API) expect(contracts[name]?.api, name).toBe(true)
    expect(contracts.saveSetting?.api).toBeUndefined()
  })
})
