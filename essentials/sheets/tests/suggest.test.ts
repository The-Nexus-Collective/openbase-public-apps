import { describe, expect, it } from 'vitest'
import { a1, a1Range, argumentAt, canReference, closeBrackets, complete, hintFor, typedName } from '../src/canvas/suggest'
import { functionNamed, signature } from '../src/canvas/functions'

const at = (text: string) => hintFor(text, text.length)
const names = (text: string) => {
  const hint = at(text)
  return hint?.kind === 'names' ? hint.names.map((f) => f.name) : null
}
const args = (text: string) => {
  const hint = at(text)
  if (hint?.kind !== 'args') return null
  return { fn: hint.fn.name, argument: argumentAt(hint.fn, hint.argument) }
}

describe('what the cell editor offers while a formula is typed', () => {
  it('offers the functions a half-typed name could become, the shortest first', () => {
    expect(names('=SU')).toEqual(['SUM', 'SUMIF', 'SUMIFS', 'SUBTOTAL', 'SUBSTITUTE', 'SUMPRODUCT'])
  })

  it('offers the whole word before the longer names that contain it', () => {
    expect(names('=S')?.[0]).toBe('SUM')
  })

  it('offers nothing for a value that is not a formula', () => {
    expect(at('SUM')).toBeNull()
    expect(at('12')).toBeNull()
  })

  it('offers the whole name it already matches, so a longer one can still be chosen', () => {
    expect(names('=sum')).toEqual(['SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT'])
  })

  it('offers nothing for the far end of a column range, where the letter is a reference', () => {
    expect(args('=SUM(A:A')).toEqual({ fn: 'SUM', argument: 0 })
    expect(args('=SUM($A')).toEqual({ fn: 'SUM', argument: 0 })
    expect(at('=Sheet1!A')).toBeNull()
  })

  it('offers nothing where the letters are part of a name already written', () => {
    expect(hintFor('=SUM(A1)', 3)).toBeNull()
    expect(hintFor('=SUM(A1)', 4)).toBeNull()
  })

  it('offers nothing inside a quoted sheet name', () => {
    expect(at("='Su")).toBeNull()
    expect(args("=IF('a,b'!A1,")).toEqual({ fn: 'IF', argument: 1 })
  })

  it('offers the names again for a word that starts a value', () => {
    expect(names('=1+SU')).toEqual(['SUM', 'SUMIF', 'SUMIFS', 'SUBTOTAL', 'SUBSTITUTE', 'SUMPRODUCT'])
    expect(names('=IF(A1>1,SU')?.[0]).toBe('SUM')
  })

  it('marks the argument being filled in once the brackets are open', () => {
    expect(args('=SUMIF(')).toEqual({ fn: 'SUMIF', argument: 0 })
    expect(args('=SUMIF(A1:A9,">2",')).toEqual({ fn: 'SUMIF', argument: 2 })
  })

  it('keeps marking a repeating last argument however many follow', () => {
    expect(args('=SUM(A1,B1,C1,')).toEqual({ fn: 'SUM', argument: 0 })
  })

  it('marks nothing beyond the last argument of a call that does not repeat', () => {
    expect(args('=ROUND(A1,2,')).toEqual({ fn: 'ROUND', argument: null })
  })

  it('offers the inner call while a nested formula is typed', () => {
    expect(names('=IF(A1>1,SUMI')).toEqual(['SUMIF', 'SUMIFS'])
    expect(args('=IF(A1>1,SUM(')).toEqual({ fn: 'SUM', argument: 0 })
  })

  it('offers nothing inside a text, where a name is only text', () => {
    expect(at('=IF(A1="SU')).toBeNull()
    expect(at('=IF(A1="a,b",SU')).not.toBeNull()
  })

  it('takes a cell reference for what it is and falls back to the open call', () => {
    expect(args('=SUM(A1')).toEqual({ fn: 'SUM', argument: 0 })
  })

  it('offers nothing again once the call is closed', () => {
    expect(at('=SUM(A1:A9)')).toBeNull()
  })

  it('completes the half-typed name and leaves the caret inside the brackets', () => {
    expect(complete('=SU', 3, functionNamed('SUMIF')!)).toEqual({ text: '=SUMIF(', caret: 7 })
    expect(complete('=IF(A1>1,SU', 11, functionNamed('SUM')!)).toEqual({ text: '=IF(A1>1,SUM(', caret: 13 })
  })

  it('completes a function without arguments with its brackets closed', () => {
    expect(complete('=TOD', 4, functionNamed('TODAY')!)).toEqual({ text: '=TODAY()', caret: 8 })
  })

  it('keeps what follows the caret', () => {
    expect(complete('=SU+B1', 3, functionNamed('SUM')!)).toEqual({ text: '=SUM(+B1', caret: 5 })
  })

  it('reads the name being typed only where one can begin', () => {
    expect(typedName('=SU', 3)).toBe('SU')
    expect(typedName('=SUM(A:A', 8)).toBeNull()
    expect(typedName('=SUM(A1)', 4)).toBeNull()
  })

  it('takes a reference where a value may begin, and nowhere else', () => {
    expect(canReference('=SUM(', 5)).toBe(true)
    expect(canReference('=SUM(A1,', 8)).toBe(true)
    expect(canReference('=1+', 3)).toBe(true)
    expect(canReference('=SUM(A1:', 8)).toBe(true)
    expect(canReference('=SUM', 4)).toBe(false)
    expect(canReference('=SUM(A1', 7)).toBe(false)
    expect(canReference('12', 2)).toBe(false)
    expect(canReference('=IF(A1="a,', 10)).toBe(false)
  })

  it('takes no reference after a percentage, which has ended a value', () => {
    expect(canReference('=A1*10%', 7)).toBe(false)
    expect(canReference('=A1*10% ', 8)).toBe(false)
  })

  it('takes a reference after every operator and separator', () => {
    for (const ch of '=(,;:+-*/^&<>') expect(canReference(`=1${ch}`, 3), ch).toBe(true)
  })

  it('looks past spaces for what the reference follows', () => {
    expect(canReference('=1+ ', 4)).toBe(true)
    expect(canReference('=A1 ', 4)).toBe(false)
    expect(canReference('=SUM(A1) ', 9)).toBe(false)
  })

  it('takes no reference that would run into what follows the caret', () => {
    expect(canReference('=A1', 1)).toBe(false)
    expect(canReference('= A1', 1)).toBe(false)
    expect(canReference('=$A$1', 1)).toBe(false)
    expect(canReference('=(1+2)', 1)).toBe(false)
    expect(canReference('=1+2', 3)).toBe(false)
    expect(canReference(`='My sheet'!A1`, 1)).toBe(false)
    expect(canReference('=Łódź!A1', 1)).toBe(false)
  })

  it('takes a reference in front of what may follow one', () => {
    expect(canReference('=SUM()', 5)).toBe(true)
    expect(canReference('=+1', 1)).toBe(true)
    expect(canReference('=SUM(,A1)', 5)).toBe(true)
    expect(canReference('=:B5', 1)).toBe(true)
  })

  it('takes a reference in place of a selected stretch', () => {
    expect(canReference('=SUM(A1)', 5, 7)).toBe(true)
    expect(canReference('=A1+B2', 1, 6)).toBe(true)
  })

  it('takes no reference in place of a selection that cuts a word or a text', () => {
    expect(canReference('=SUM(A1)', 5, 6)).toBe(false)
    expect(canReference('=SUM(A1)', 6, 7)).toBe(false)
    expect(canReference('=1&"ab"', 3, 5)).toBe(false)
    expect(canReference('=A1', 0, 3)).toBe(false)
  })

  it('writes a cell the way a formula names it', () => {
    expect(a1({ row: 0, col: 0 })).toBe('A1')
    expect(a1({ row: 4, col: 25 })).toBe('Z5')
    expect(a1({ row: 0, col: 26 })).toBe('AA1')
    expect(a1({ row: 1048575, col: 16383 })).toBe('XFD1048576')
  })

  it('writes a dragged rectangle from whichever corner it started', () => {
    expect(a1Range({ row: 0, col: 0 }, { row: 0, col: 0 })).toBe('A1')
    expect(a1Range({ row: 0, col: 0 }, { row: 4, col: 2 })).toBe('A1:C5')
    expect(a1Range({ row: 4, col: 2 }, { row: 0, col: 0 })).toBe('A1:C5')
    expect(a1Range({ row: 4, col: 0 }, { row: 0, col: 2 })).toBe('A1:C5')
  })

  it('closes the brackets a formula still has open, as Excel does on Enter', () => {
    expect(closeBrackets('=SUM(A1:A3')).toBe('=SUM(A1:A3)')
    expect(closeBrackets('=IF(A1>1,SUM(B1:B2')).toBe('=IF(A1>1,SUM(B1:B2))')
    expect(closeBrackets('=SUM(A1:A3)')).toBe('=SUM(A1:A3)')
  })

  it('leaves alone what is not a formula with brackets open', () => {
    expect(closeBrackets('12')).toBe('12')
    expect(closeBrackets('a (note')).toBe('a (note')
    expect(closeBrackets('=IF(A1="a (b"')).toBe('=IF(A1="a (b")')
    expect(closeBrackets('=IF(A1="unclosed')).toBe('=IF(A1="unclosed')
  })

  it('writes a signature the way the hint shows it', () => {
    expect(signature(functionNamed('SUMIF')!)).toBe('SUMIF(range, criteria, [sum_range])')
    expect(signature(functionNamed('SUM')!)).toBe('SUM(number…)')
    expect(signature(functionNamed('TODAY')!)).toBe('TODAY()')
  })
})
