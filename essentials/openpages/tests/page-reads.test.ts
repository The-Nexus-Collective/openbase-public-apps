import { describe, expect, it } from 'vitest'
import type { LiveChange } from '@openbase/app-sdk/client'
import { batched } from '../src/canvas/batch'
import { needsOf, othersVisiting } from '../src/pages/page-reads'

const change = (record?: Record<string, unknown>): LiveChange => ({ type: 'change', seq: 1, op: record ? 'upsert' : 'delete', collection: 'pageViews', id: 'v1', version: 1, ...(record ? { record } : {}) }) as LiveChange

describe('what a page reads on open', () => {
  it('needs database previews only for an inline database or linked view, and reminders only for a date', () => {
    expect(needsOf('Plain text with an @mention')).toEqual({ databases: false, dates: false })
    expect(needsOf('[Tasks](/pages/D1 "database")')).toEqual({ databases: true, dates: false })
    expect(needsOf('[Board](/pages/D-2 "linked") and [a page](/pages/P1)')).toEqual({ databases: true, dates: false })
    expect(needsOf('Due @2026-12-03 10:00')).toEqual({ databases: false, dates: true })
  })

  it('reloads visitors for someone else viewing this page, not for my own visit or another page', () => {
    const touches = othersVisiting('A', 'me')
    expect(touches(change({ page: 'A', person: 'me' }))).toBe(false)
    expect(touches(change({ page: 'B', person: 'ann' }))).toBe(false)
    expect(touches(change({ page: 'A', person: 'ann' }))).toBe(true)
    expect(touches(change())).toBe(true)
  })

  it('sends what is asked in one turn together, once', async () => {
    const sent: number[][] = []
    const ask = batched<number>((items) => sent.push(items))
    ask(1)
    ask(2)
    ask(3)
    expect(sent).toEqual([])
    await Promise.resolve()
    expect(sent).toEqual([[1, 2, 3]])
    ask(4)
    await Promise.resolve()
    expect(sent).toEqual([[1, 2, 3], [4]])
  })
})
