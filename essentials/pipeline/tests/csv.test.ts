import { describe, expect, it } from 'vitest'
import { parseCsv } from '../server/csv'

describe('parseCsv (RFC 4180)', () => {
  it('parses quoted fields with commas, escaped quotes, embedded newlines, CRLF and BOM', () => {
    const csv = [
      '\uFEFF"email","name","company","title","linkedinUrl"',
      'anna@mueller-meier.de,"Müller, Anna","Müller, Meier GmbH","VP, Operations & ""Cloud""",https://linkedin.com/in/annamueller',
      'max@nord.de,Max Berger,"Nord\nLogistics GmbH",CFO,',
      '',
    ].join('\r\n')

    expect(parseCsv(csv)).toEqual([
      ['email', 'name', 'company', 'title', 'linkedinUrl'],
      [
        'anna@mueller-meier.de',
        'Müller, Anna',
        'Müller, Meier GmbH',
        'VP, Operations & "Cloud"',
        'https://linkedin.com/in/annamueller',
      ],
      ['max@nord.de', 'Max Berger', 'Nord\nLogistics GmbH', 'CFO', ''],
    ])
  })

  it('handles spaces before quotes and skips blank rows', () => {
    const csv = 'a@b.com, "Meier, Klaus", "K & M, KG"\n\n   \nb@c.com,Lisa,Acme'
    expect(parseCsv(csv)).toEqual([
      ['a@b.com', 'Meier, Klaus', 'K & M, KG'],
      ['b@c.com', 'Lisa', 'Acme'],
    ])
  })
})
