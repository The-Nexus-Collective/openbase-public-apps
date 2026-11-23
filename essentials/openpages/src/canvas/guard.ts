import { parseEnvelope } from '../../shared/blocks/envelope'

export type GuardOptions = {
  save: (bytes: Uint8Array) => Promise<boolean>
  large: (large: boolean) => void
  refused: () => void
  refusedAfter?: number
}

export function guardStore(options: GuardOptions): (bytes: Uint8Array) => Promise<boolean> {
  const after = options.refusedAfter ?? 2
  let refused = 0
  let large = false
  return async (bytes) => {
    const readable = parseEnvelope(new TextDecoder().decode(bytes)) !== null
    if (readable === large) {
      large = !readable
      options.large(large)
    }
    if (!readable) return false
    const ok = await options.save(bytes).catch(() => false)
    refused = ok ? 0 : refused + 1
    if (refused === after) options.refused()
    return ok
  }
}
