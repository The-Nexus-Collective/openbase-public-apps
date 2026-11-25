import { describe, expect, it } from 'vitest'
import { parseEnvelope } from '../shared/blocks/envelope'
import { toMarkdown } from '../shared/blocks/markdown'
import { cardUpdates, type LinkCard } from '../src/canvas/link-cards'

const card: LinkCard = { url: 'https://shop.example/item', title: 'A chair', description: 'Oak', site: 'Shop', icon: 'file:icon-1', image: 'file:image-1' }

describe('link cards on a page', () => {
  it('fills a bookmark of the address once, keeping a title someone wrote', () => {
    const blocks = [
      { id: 'b1', type: 'bookmark', props: { url: card.url, title: 'shop.example', site: '' } },
      { id: 'b2', type: 'bookmark', props: { url: card.url, title: 'My chair', site: '' } },
      { id: 'b3', type: 'bookmark', props: { url: card.url, title: 'Done', site: 'Shop' } },
      { id: 'b4', type: 'bookmark', props: { url: 'https://other.example/', title: '', site: '' } },
    ]
    expect(cardUpdates(blocks, card)).toEqual([
      { id: 'b1', props: { title: 'A chair', description: 'Oak', site: 'Shop', icon: 'file:icon-1', image: 'file:image-1' } },
      { id: 'b2', props: { title: 'My chair', description: 'Oak', site: 'Shop', icon: 'file:icon-1', image: 'file:image-1' } },
    ])
  })

  it('names a link mention of the address with the title and icon, also inside columns', () => {
    const mention = { type: 'linkMention', props: { url: card.url, label: '', icon: '' } }
    const named = { type: 'linkMention', props: { url: card.url, label: 'Kept', icon: '' } }
    const blocks = [{ id: 'cols', type: 'columnList', children: [{ id: 'col', type: 'column', children: [{ id: 'p1', type: 'paragraph', content: [{ type: 'text', text: 'See ' }, mention, named] }] }] }]
    expect(cardUpdates(blocks, card)).toEqual([{ id: 'p1', content: [{ type: 'text', text: 'See ' }, { type: 'linkMention', props: { url: card.url, label: 'A chair', icon: 'file:icon-1' } }, named] }])
  })

  it('keeps a link mention through the stored blocks and refuses addresses and icons that are not', () => {
    const read = parseEnvelope(
      JSON.stringify({
        v: 1,
        blocks: [
          {
            id: 'p1',
            type: 'paragraph',
            props: {},
            content: [
              { type: 'linkMention', props: { url: card.url, label: 'A chair', icon: 'file:icon-1' } },
              { type: 'linkMention', props: { url: 'javascript:alert(1)', label: 'Bad', icon: '' } },
              { type: 'linkMention', props: { url: card.url, label: '', icon: 'https://tracker.example/p.gif' } },
            ],
            children: [],
          },
        ],
        provenance: {},
      }),
    )
    expect(read?.blocks[0]?.content).toEqual([
      { type: 'linkMention', props: { url: card.url, label: 'A chair', icon: 'file:icon-1' } },
      { type: 'text', text: 'Bad', styles: {} },
      { type: 'linkMention', props: { url: card.url, label: '', icon: '' } },
    ])
  })

  it('writes a link mention as a link in markdown', () => {
    const md = toMarkdown([
      { id: 'p1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Buy ', styles: {} }, { type: 'linkMention', props: { url: card.url, label: 'A chair', icon: 'file:icon-1' } }], children: [] },
      { id: 'p2', type: 'paragraph', props: {}, content: [{ type: 'linkMention', props: { url: card.url, label: '', icon: '' } }], children: [] },
    ])
    expect(md).toBe(`Buy [A chair](${card.url})\n\n<${card.url}>`)
  })
})
