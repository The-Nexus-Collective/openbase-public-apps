import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIPBOARD_ALARM, Clipboard, clearIfHolds, digestOf } from '../src/clipboard'
import { fakeAlarms, memoryArea } from './harness'

function setup() {
  const system = { text: '' }
  const session = memoryArea()
  let clipboard: Clipboard | undefined
  const cleared: boolean[] = []
  const alarms = fakeAlarms(async (name) => {
    cleared.push(await clipboard!.alarm(name))
  })
  clipboard = new Clipboard(session, alarms, {
    write: async (text) => {
      system.text = text
    },
    clearIf: (digest) => clearIfHolds(() => system.text, (text) => (system.text = text), digest),
  })
  return { system, session, alarms, clipboard, cleared }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-25T10:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('clipboard clearing', () => {
  it('clears the copied value after the delay', async () => {
    const { system, clipboard } = setup()
    await clipboard.copy('correct horse battery', 90)
    expect(system.text).toBe('correct horse battery')
    await vi.advanceTimersByTimeAsync(89_999)
    expect(system.text).toBe('correct horse battery')
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(system.text).toBe(''))
  })

  it('leaves the clipboard alone when the person copied something else meanwhile', async () => {
    const { system, clipboard, cleared } = setup()
    await clipboard.copy('correct horse battery', 30)
    await vi.advanceTimersByTimeAsync(10_000)
    system.text = 'a link I copied'
    await vi.advanceTimersByTimeAsync(20_000)
    await vi.waitFor(() => expect(cleared).toEqual([false]))
    expect(system.text).toBe('a link I copied')
  })

  it('clears only the latest copy, at its own time', async () => {
    const { system, clipboard } = setup()
    await clipboard.copy('first', 30)
    await vi.advanceTimersByTimeAsync(20_000)
    await clipboard.copy('second', 30)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(system.text).toBe('second')
    await vi.advanceTimersByTimeAsync(20_000)
    await vi.waitFor(() => expect(system.text).toBe(''))
  })

  it('never clears with “Never”, and keeps no trace of the value', async () => {
    const { system, session, alarms, clipboard } = setup()
    await clipboard.copy('first', 30)
    await clipboard.copy('kept', 0)
    expect(alarms.pending()).toEqual([])
    expect(session.data.has('clipboard')).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(system.text).toBe('kept')
  })

  it('remembers only a digest of the copied value', async () => {
    const { session, clipboard } = setup()
    await clipboard.copy('correct horse battery', 90)
    expect(session.data.get('clipboard')).toBe(await digestOf('correct horse battery'))
    expect(JSON.stringify([...session.data.values()])).not.toContain('correct horse battery')
  })

  it('ignores alarms that are not its own', async () => {
    const { clipboard } = setup()
    expect(await clipboard.alarm('idle-lock')).toBe(false)
    expect(await clipboard.alarm(CLIPBOARD_ALARM)).toBe(false)
  })
})
