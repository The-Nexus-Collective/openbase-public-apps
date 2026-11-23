import { describe, expect, it } from 'vitest'
import { errorText, stringsFor } from '../src/strings'

describe('error text', () => {
  it('shows the error message as it is written', () => {
    expect(errorText(new Error('disk $& full {error} $$'), stringsFor('en'))).toBe('Something went wrong: disk $& full {error} $$')
  })
})
