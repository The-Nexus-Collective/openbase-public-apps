// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc, yDocToBlocks } from '@blocknote/core/yjs'
import { describe, expect, it } from 'vitest'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import { FRAGMENT, schema } from '../src/canvas/schema'

const PAGE = [
  '# Depot',
  '## Opening hours',
  'The depot opens at **five** and *closes* at ~~22~~ 23, see `gate.yml` and [the map](https://example.org/map).',
  '> Trams leave from the east gate.',
  '- Keys at the lodge\n- Badges at the desk\n  - Blue for staff\n  - Red for guests',
  '1. Sign in\n2. Collect the radio',
  '- [x] Brakes checked\n- [ ] Lights checked',
  '```yaml\ngate: east\n```',
  '---',
  '| Line | Start |\n| --- | --- |\n| 4 | 05:10 |\n| 9 | 05:25 |',
  '![The east gate](file:0b8f2a54-3c1d-4e7f-9a6b-1c2d3e4f5a6b)',
  '[Timetable.pdf](file:7d9e1f20-5a4b-4c3d-8e2f-6a7b8c9d0e1f)',
  '<details>\n<summary>Night service</summary>\n\nOnly line 4 runs.\n\n- Every 30 minutes\n\n</details>',
  'See [[tram-depot]] and [[mill-road-sheds|the sheds]].',
].join('\n\n')

describe('the editor and the content file', () => {
  it('takes the blocks the server writes and gives the same page back', () => {
    const editor = BlockNoteEditor.create({ schema })
    const written = fromMarkdown(PAGE)
    const doc = blocksToYDoc(editor, written.blocks as never, FRAGMENT)
    const back = yDocToBlocks(editor, doc, FRAGMENT)

    expect(back.map((b) => b.id)).toEqual(written.blocks.map((b) => b.id))
    expect(back.map((b) => b.type)).toEqual(written.blocks.map((b) => b.type))
    const envelope = parseEnvelope(serializeEnvelope({ v: 1, blocks: back as never, provenance: {} }))
    expect(envelope).not.toBeNull()
    expect(toMarkdown(envelope!.blocks)).toBe(PAGE)
  })
})
