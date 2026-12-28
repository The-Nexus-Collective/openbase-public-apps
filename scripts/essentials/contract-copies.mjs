#!/usr/bin/env node
// Every GTM essential app carries byte-identical copies of Pipeline's shared contract files
// (`shared/contracts.ts`, `shared/outbound-contracts.ts`, `shared/crm-contracts.ts`), because
// each Essential publishes only its own folder (ADR 0095). This check fails when any copy
// diverges from `essentials/pipeline/shared/<file>` or when `pipeline/shared/crm-contracts.ts`
// diverges from OpenCRM's canonical `essentials/crm/contract.ts`.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')
const ESSENTIALS_DIR = join(ROOT, 'essentials')
const CANONICAL_APP = 'pipeline'
const CONTRACT_FILES = ['contracts.ts', 'outbound-contracts.ts', 'crm-contracts.ts']

const apps = readdirSync(ESSENTIALS_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()

const problems = []
const checked = new Map(CONTRACT_FILES.map((f) => [f, []]))

for (const file of CONTRACT_FILES) {
  const canonicalPath = join(ESSENTIALS_DIR, CANONICAL_APP, 'shared', file)
  if (!existsSync(canonicalPath)) {
    problems.push(`canonical file essentials/${CANONICAL_APP}/shared/${file} is missing`)
    continue
  }
  const canonicalBytes = readFileSync(canonicalPath)
  checked.get(file).push(CANONICAL_APP)

  for (const app of apps) {
    if (app === CANONICAL_APP) continue
    const copyPath = join(ESSENTIALS_DIR, app, 'shared', file)
    if (!existsSync(copyPath)) continue
    checked.get(file).push(app)
    const copyBytes = readFileSync(copyPath)
    if (Buffer.compare(canonicalBytes, copyBytes) !== 0) {
      problems.push(`essentials/${app}/shared/${file} differs from essentials/${CANONICAL_APP}/shared/${file}`)
    }
  }
}

const crmCheck = spawnSync('npx', ['tsx', join(ROOT, 'scripts/essentials/contract-copies-crm.ts')], {
  cwd: ROOT,
  encoding: 'utf8',
})
if (crmCheck.stdout) process.stdout.write(crmCheck.stdout)
if (crmCheck.stderr) process.stderr.write(crmCheck.stderr)
if (crmCheck.status !== 0) {
  problems.push('essentials/pipeline/shared/crm-contracts.ts CRM_CONTRACTS does not deep-equal essentials/crm/contract.ts CONTRACTS')
}

if (problems.length) {
  for (const p of problems) console.error(`::error::${p}`)
  console.error(
    'Shared contract copies under essentials/*/shared/{contracts,outbound-contracts,crm-contracts}.ts must stay byte-identical to essentials/pipeline/shared/ and match essentials/crm/contract.ts.',
  )
  process.exit(1)
}

for (const file of CONTRACT_FILES) {
  console.log(`contracts: shared/${file} agrees across ${checked.get(file).join(', ')}`)
}
