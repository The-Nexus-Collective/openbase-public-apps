import { describe, expect, it } from 'vitest'
import { loadStrings, stringsFor, titles } from '../src/i18n'

describe('the strings of a language load when it is first used', () => {
  it('names the pages in every language from the start, and gives the rest of a language once it loaded', async () => {
    expect(titles('library')).toEqual({ de: expect.any(String), nb: expect.any(String), pl: expect.any(String) })
    expect(stringsFor('pl-PL')).toBe(stringsFor('en'))
    const polish = await loadStrings('pl-PL')
    expect(polish.library).toBe(titles('library').pl)
    expect(polish.page).not.toBe(stringsFor('en').page)
    expect(stringsFor('pl')).toBe(polish)
    expect(await loadStrings('nn')).toBe(stringsFor('nb'))
  })
})
