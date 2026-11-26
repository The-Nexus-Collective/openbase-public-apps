// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { describe, expect, it } from 'vitest'
import { schema } from '../src/canvas/schema'

const MARKDOWN = [
  '# Depot',
  '> Trams leave from the east gate.',
  '- Keys\n  - Blue for staff\n    - Spare in the safe\n- Badges',
  '1. Sign in\n2. Collect the radio',
  '- [x] Brakes checked\n- [ ] Lights checked',
  '```yaml\ngate: east\n```',
  '| Line | Start |\n| --- | --- |\n| 4 | 05:10 |',
  '![The east gate](https://example.org/gate.png)',
  '---',
].join('\n\n')

type Shown = { type: string; props: Record<string, unknown>; content?: unknown; children: Shown[] }

const shape = (blocks: Shown[]): unknown[] => blocks.map((b) => [b.type, ...(b.children.length ? [shape(b.children)] : [])])

describe('pasting Markdown', () => {
  it('turns headings, quotes, nested lists, numbered lists, task lists, code, tables, images and rules into blocks', () => {
    const editor = BlockNoteEditor.create({ schema })
    const blocks = editor.tryParseMarkdownToBlocks(MARKDOWN) as unknown as Shown[]
    expect(shape(blocks)).toEqual([
      ['heading'],
      ['quote'],
      ['bulletListItem', [['bulletListItem', [['bulletListItem']]]]],
      ['bulletListItem'],
      ['numberedListItem'],
      ['numberedListItem'],
      ['checkListItem'],
      ['checkListItem'],
      ['codeBlock'],
      ['table'],
      ['image'],
      ['divider'],
    ])
    expect(blocks[6]!.props.checked).toBe(true)
    expect(blocks[7]!.props.checked).toBe(false)
    expect(blocks[8]!.props.language).toBe('yaml')
    expect(blocks[10]!.props.url).toBe('https://example.org/gate.png')
  })
})
