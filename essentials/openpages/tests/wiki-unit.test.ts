import { describe, expect, it } from 'vitest'
import { mapLimited } from '../server/wiki'

const gate = () => {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('mapLimited', () => {
  it('runs at most the limit at once and keeps the results in input order', async () => {
    const gates = [gate(), gate(), gate(), gate(), gate()]
    const started: number[] = []
    let running = 0
    let most = 0
    const done = mapLimited([0, 1, 2, 3, 4], 2, async (i) => {
      started.push(i)
      running++
      most = Math.max(most, running)
      await gates[i]!.opened
      running--
      return `r${i}`
    })
    await settle()
    expect(started).toEqual([0, 1])
    gates[1]!.open()
    await settle()
    expect(started).toEqual([0, 1, 2])
    gates[2]!.open()
    gates[0]!.open()
    await settle()
    expect(started).toEqual([0, 1, 2, 3, 4])
    gates[4]!.open()
    gates[3]!.open()
    expect(await done).toEqual(['r0', 'r1', 'r2', 'r3', 'r4'])
    expect(most).toBe(2)
  })

  it('answers an empty list without running anything', async () => {
    let runs = 0
    expect(
      await mapLimited([], 3, async () => {
        runs++
      }),
    ).toEqual([])
    expect(runs).toBe(0)
  })
})
