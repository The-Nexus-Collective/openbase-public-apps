import { describe, expect, it } from 'vitest'
import { moveQuick, placeQuick, quickPage, toggleQuick } from '../src/quick-entries'

const many = (n: number) => Array.from({ length: n }, (_, i) => quickPage(`p${i}`))

describe('sidebar shortcuts', () => {
  it('adds a shortcut at the end and takes it away again', () => {
    const added = toggleQuick(['page'], quickPage('p1'))
    expect(added).toEqual(['page', 'p:p1'])
    expect(toggleQuick(added!, 'page')).toEqual(['p:p1'])
  })

  it('adds no 26th shortcut, as Notion does', () => {
    expect(toggleQuick(many(25), 'library')).toBeNull()
    expect(toggleQuick(many(25), 'p:p0')).toHaveLength(24)
  })

  it('moves a shortcut and goes no further than the ends', () => {
    const moved = moveQuick(['page', 'database'], 'database', -1)
    expect(moved).toEqual(['database', 'page'])
    expect(moveQuick(moved, 'database', -1)).toBe(moved)
  })

  it('places a dragged shortcut before another, or last', () => {
    expect(placeQuick(['page', 'database', 'library'], 'library', 'page')).toEqual(['library', 'page', 'database'])
    expect(placeQuick(['page', 'database'], 'p:p1', null)).toEqual(['page', 'database', 'p:p1'])
  })
})
