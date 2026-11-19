import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { pageFiles } from '../src/canvas/files'

const ref = (id: string): FileRef => ({ id, name: `${id}.png`, size: 3, contentType: 'image/png' })

function shell() {
  const state = { listed: [] as FileRef[], reads: [] as string[], saved: [] as string[], announced: [] as string[], asked: 0 }
  const files = pageFiles({
    files: () => state.listed,
    readFile: async (file) => {
      state.reads.push(file.id)
      return new Blob([file.id], { type: 'image/png' })
    },
    saveFile: async (_data, name) => {
      state.saved.push(name)
      return ref(`stored-${state.saved.length}`)
    },
    stored: (file) => state.announced.push(file.id),
    missing: () => {
      state.asked += 1
    },
  })
  return { state, files }
}

const text = async (url: string) => (await fetch(url)).text()

describe('pictures and files in the editor', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('stores a new picture through the shell and shows it without reading it back', async () => {
    const { state, files } = shell()
    const address = await files.upload(new File(['abc'], 'gate.png', { type: 'image/png' }))
    expect(address).toBe('file:stored-1')
    expect(state).toMatchObject({ saved: ['gate.png'], announced: ['stored-1'], reads: [], asked: 0 })
    expect(await text(await files.resolve(address))).toBe('abc')
    expect(state.reads).toEqual([])
  })

  it('reads a picture of the page once, however often it is shown', async () => {
    const { state, files } = shell()
    state.listed = [ref('a'), ref('b')]
    const [first, second] = await Promise.all([files.resolve('file:a'), files.resolve('file:a')])
    expect(first).toBe(second)
    expect(await text(first)).toBe('a')
    expect(await files.resolve('file:a')).toBe(first)
    expect(state).toMatchObject({ reads: ['a'], asked: 0 })
  })

  it('asks the shell for a picture it was not given, and shows it once it is there', async () => {
    const { state, files } = shell()
    const waiting = files.resolve('file:late')
    const also = files.resolve('file:later')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(state.asked).toBe(1)
    state.listed = [ref('late')]
    await vi.advanceTimersByTimeAsync(500)
    expect(await text(await waiting)).toBe('late')

    await vi.advanceTimersByTimeAsync(8_000)
    expect(await also).toBe('')
    state.listed = [ref('late'), ref('later')]
    expect(await text(await files.resolve('file:later'))).toBe('later')
    expect(state.reads).toEqual(['late', 'later'])
  })

  it('leaves every other address as it is', async () => {
    const { state, files } = shell()
    expect(await files.resolve('https://example.org/a.png')).toBe('https://example.org/a.png')
    expect(await files.resolve('')).toBe('')
    expect(state).toMatchObject({ reads: [], asked: 0 })
  })
})
