import { describe, expect, it } from 'vitest'
import { anchorsOf } from '../server/runs'

describe('the notice day (OPEN-233)', () => {
  it('takes the day HR Core says the notice was received; a day HR records on the run wins', () => {
    const exit = { anchors: { exit: '2027-01-15', lastWorkingDay: '2027-01-15', notice: '2026-12-11' } }
    expect(anchorsOf(exit, {})).toEqual({ exit: '2027-01-15', lastWorkingDay: '2027-01-15', notice: '2026-12-11' })
    expect(anchorsOf(exit, { noticeOn: '2026-12-12' })).toMatchObject({ notice: '2026-12-12' })
    expect(anchorsOf({ anchors: { exit: '2027-01-15', lastWorkingDay: '2027-01-15' } }, {})).toMatchObject({ notice: null })
  })
})
