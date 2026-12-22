import { describe, expect, it } from 'vitest'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'

const held = new Set(Object.keys(app.contracts?.holds ?? {}))

const refOutputs = Object.entries(CONTRACTS).flatMap(([key, def]) =>
  Object.entries(def.actions).flatMap(([action, a]) =>
    Object.entries(a.output.properties ?? {})
      .filter(([name, p]) => name !== 'id' && (p as { ref?: string }).ref)
      .map(([name, p]) => `${key}.${action}.${name} -> ${(p as { ref: string }).ref}`),
  ),
)

describe('the records HR Core answers by id', () => {
  it('names in every ref output a contract HR Core holds, so the platform answers it as a ref', () => {
    expect(refOutputs.length).toBeGreaterThanOrEqual(13)
    expect(refOutputs.filter((o) => !held.has(o.split(' -> ')[1]!))).toEqual([])
  })
})
