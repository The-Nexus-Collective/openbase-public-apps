import { deepStrictEqual } from 'node:assert'
import { CONTRACTS } from '../../essentials/crm/contract'
import { CRM_CONTRACTS } from '../../essentials/pipeline/shared/crm-contracts'

try {
  deepStrictEqual(CRM_CONTRACTS, CONTRACTS)
  console.log('contracts: pipeline/shared/crm-contracts.ts CRM_CONTRACTS matches crm/contract.ts CONTRACTS')
} catch (err) {
  console.error('::error::CRM_CONTRACTS in essentials/pipeline/shared/crm-contracts.ts differs from CONTRACTS in essentials/crm/contract.ts')
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
}
