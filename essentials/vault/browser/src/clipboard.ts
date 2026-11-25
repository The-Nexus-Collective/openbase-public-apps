import { base64urlnopad } from '@scure/base'
import type { Alarms } from './locks'
import type { Area } from './store'

export const CLIPBOARD_ALARM = 'clipboard-clear'
const KEY = 'clipboard'

export async function digestOf(text: string): Promise<string> {
  return base64urlnopad.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`vault-clipboard-v1\u0000${text}`))))
}

export async function clearIfHolds(read: () => string, write: (text: string) => void, digest: string): Promise<boolean> {
  if ((await digestOf(read())) !== digest) return false
  write('')
  return true
}

export type Board = {
  write(text: string): Promise<void>
  clearIf(digest: string): Promise<boolean>
}

export class Clipboard {
  constructor(
    private readonly session: Area,
    private readonly alarms: Alarms,
    private readonly board: Board,
    private readonly now: () => number = Date.now,
  ) {}

  async copy(text: string, seconds: number): Promise<void> {
    await this.board.write(text)
    if (seconds > 0) {
      await this.session.set({ [KEY]: await digestOf(text) })
      await this.alarms.create(CLIPBOARD_ALARM, { when: this.now() + seconds * 1000 })
      return
    }
    await this.session.remove(KEY)
    await this.alarms.clear(CLIPBOARD_ALARM)
  }

  async alarm(name: string): Promise<boolean> {
    if (name !== CLIPBOARD_ALARM) return false
    const digest = (await this.session.get(KEY))[KEY]
    await this.session.remove(KEY)
    return typeof digest === 'string' ? this.board.clearIf(digest) : false
  }
}
