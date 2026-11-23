import { describe, expect, it } from 'vitest'
import { textFor } from '../src/i18n'
import { noticeText } from '../server/index'

describe('filling in a text', () => {
  it('puts names in as they are written, once', () => {
    expect(textFor('en')('problem_fileTooLarge', { name: 'a$&b {max}.png', max: 5 })).toBe('a$&b {max}.png is larger than 5 MB')
  })

  it('leaves a name that was not given as it is written', () => {
    expect(textFor('en')('problem_fileTooLarge', { max: 5 })).toBe('{name} is larger than 5 MB')
  })

  it('gives the text as it is when there is nothing to fill in', () => {
    expect(textFor('en')('problem_fileTooLarge')).toBe('{name} is larger than {max} MB')
  })

  it('a notice shows the post as it was written', () => {
    expect(noticeText('A post failed on {channel}: {text}', { text: 'Sale {channel} $& $$', channel: 'LinkedIn' })).toBe('A post failed on LinkedIn: Sale {channel} $& $$')
  })
})
