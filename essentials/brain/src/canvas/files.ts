import type { FileRef } from '@openbase/app-sdk'

export type FileHost = {
  files: () => FileRef[]
  readFile: (file: FileRef) => Promise<Blob>
  saveFile: (data: Blob, name: string) => Promise<FileRef>
  stored: (file: FileRef) => void
  missing: () => void
}

const WAIT_MS = 8_000
const STEP_MS = 250
const ASK_AGAIN_MS = 2_000

export function pageFiles(host: FileHost) {
  const shown = new Map<string, Promise<string>>()
  let asked = 0

  async function find(id: string): Promise<string> {
    const listed = () => host.files().find((f) => f.id === id)
    if (!listed() && Date.now() - asked >= ASK_AGAIN_MS) {
      asked = Date.now()
      host.missing()
    }
    for (let waited = 0; !listed() && waited < WAIT_MS; waited += STEP_MS) await new Promise((done) => setTimeout(done, STEP_MS))
    const file = listed()
    return file ? URL.createObjectURL(await host.readFile(file)) : ''
  }

  return {
    async upload(file: File): Promise<string> {
      const stored = await host.saveFile(file, file.name)
      shown.set(stored.id, Promise.resolve(URL.createObjectURL(file)))
      host.stored(stored)
      return `file:${stored.id}`
    },
    resolve(url: string): Promise<string> {
      if (!url.startsWith('file:')) return Promise.resolve(url)
      const id = url.slice(5)
      const known = shown.get(id)
      if (known) return known
      const found = find(id).catch(() => '')
      shown.set(id, found)
      void found.then((made) => {
        if (!made && shown.get(id) === found) shown.delete(id)
      })
      return found
    },
    release(): void {
      for (const made of shown.values()) void made.then((url) => url && URL.revokeObjectURL(url))
      shown.clear()
    },
  }
}
