import { describe, expect, it } from 'vitest'
import { PAGE_FILE_MB } from '../openbase.app'
import type { Ctx, PageState } from '../server/engine'
import { exportOne, Folder, type Exported } from '../server/exporting'
import { copyInto } from '../server/look'
import { copyFiles } from '../server/move'

const MB = 1024 * 1024
const video = { id: 'video', name: 'Talk [1].mp4', size: PAGE_FILE_MB * MB, contentType: 'video/mp4' }
const note = { id: 'note', name: 'Note.pdf', size: MB, contentType: 'application/pdf' }

function holding(...files: (typeof video)[]) {
  const inserted: { page: string; file: string }[] = []
  const ctx = {
    db: {
      collection: () => ({
        list: async () => files.map((file) => ({ id: `asset-${file.id}`, file })),
        insert: async (data: { page: string; file: { id: string } }) => (inserted.push({ page: data.page, file: data.file.id }), { id: `made-${data.file.id}` }),
      }),
    },
    files: { copy: async (id: string) => ({ ...files.find((f) => f.id === id)!, id: `copy-${id}` }) },
  } as unknown as Ctx
  return { ctx, inserted }
}

describe('files too large to read at once', () => {
  it('go along when blocks move to another page', async () => {
    const { ctx, inserted } = holding(video, note)
    const files = await copyFiles(ctx, 'from', 'to', new Set(['video']))
    expect([...files]).toEqual([['video', 'copy-video']])
    expect(inserted).toEqual([{ page: 'to', file: 'copy-video' }])
  })

  it('go along when a page is duplicated', async () => {
    const { ctx, inserted } = holding(video)
    await copyInto(ctx, { id: 'from' } as PageState, { id: 'to' } as PageState).catch(() => undefined)
    expect(inserted).toEqual([{ page: 'to', file: 'copy-video' }])
  })

  it('stay out of an export, which keeps their names and the other files', async () => {
    const { ctx } = holding(video, note)
    const folder = new Folder()
    const out: Exported = { pages: [], tables: [], files: [] }
    const page = { id: 'p', title: 'Talks', kind: null, body: 'See [Talk \\[1\\].mp4](file:video) and [Note.pdf](file:note).' } as unknown as PageState
    await exportOne(ctx, { page, path: 'Talks.md', folder: 'Talks' }, { folderOf: () => folder, bySlug: new Map(), fileIds: false }, out)
    expect(out.files.map((f) => f.file)).toEqual(['note'])
    expect(out.pages[0]!.markdown).toBe('# Talks\n\nSee Talk \\[1\\].mp4 and [Note.pdf](Talks/Note.pdf).\n')
  })
})
