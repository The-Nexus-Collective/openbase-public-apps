import { describe, expect, it } from 'vitest'
import { accessOf, levelFor, policyOf, propertyLevel, type PropertyAccess } from '../shared/property-access'

const properties = [
  { id: 'p1', type: 'number', slot: 'number1' },
  { id: 'p2', type: 'person', slot: 'person2' },
  { id: 'p3', type: 'date', slot: 'date1' },
]
const me = (id: string, teams: string[] = []) => ({ id, teams })

describe('property access, mapped onto the slots of a row', () => {
  const access: PropertyAccess = { default: 'none', except: [{ person: 'ann', level: 'write' }, { team: 'sales', level: 'read' }, { property: 'p2', level: 'read' }] }

  it('names the slot of a person property and reads it back', () => {
    const policy = policyOf(access, properties)
    expect(policy).toEqual({ default: 'none', except: [{ person: 'ann', level: 'write' }, { team: 'sales', level: 'read' }, { field: 'person2', level: 'read' }] })
    expect(accessOf({ number1: policy }, properties[0]!, properties)).toEqual(access)
    expect(accessOf({}, properties[0]!, properties)).toBeNull()
  })

  it('gives the highest level naming the person, else the default', () => {
    const policy = policyOf(access, properties)
    expect(levelFor(policy, me('bob'))).toBe('none')
    expect(levelFor(policy, me('ann'))).toBe('write')
    expect(levelFor(policy, me('bob', ['sales']))).toBe('read')
    expect(levelFor(policy, me('bob'), { person2: ['bob'] })).toBe('read')
    expect(levelFor(undefined, me('bob'))).toBe('write')
  })

  it('takes the lowest level over both slots of a date', () => {
    expect(propertyLevel({ date1: { default: 'read' }, dateEnd1: { default: 'none' } }, properties[2]!, me('bob'))).toBe('none')
    expect(propertyLevel({ date1: { default: 'read' }, dateEnd1: { default: 'read' } }, properties[2]!, me('bob'))).toBe('read')
  })
})
