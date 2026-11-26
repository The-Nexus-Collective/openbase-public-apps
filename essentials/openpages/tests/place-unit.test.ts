import { describe, expect, it } from 'vitest'
import { placeText, readPlace } from '../shared/place'

describe('a place', () => {
  it('keeps an address, with coordinates typed by hand written after it', () => {
    expect(placeText(' Karl Johans gate 1, Oslo ')).toBe('Karl Johans gate 1, Oslo')
    expect(placeText({ address: 'Karl Johans gate 1, Oslo', lat: 59.9139, lng: 10.7522 })).toBe('Karl Johans gate 1, Oslo (59.91390, 10.75220)')
    expect(placeText('Rynek 1, Kraków (50.0617, 19.9373)')).toBe('Rynek 1, Kraków (50.06170, 19.93730)')
    expect(placeText({ lat: -33.8568, lng: 151.2153 })).toBe('(-33.85680, 151.21530)')
    expect(readPlace('Rynek 1, Kraków (50.06170, 19.93730)')).toEqual({ address: 'Rynek 1, Kraków', lat: 50.0617, lng: 19.9373 })
    expect(readPlace('Harbour Street 4')).toEqual({ address: 'Harbour Street 4', lat: null, lng: null })
  })

  it('refuses coordinates off the globe, half a pair, and nothing at all', () => {
    expect(placeText('Somewhere (91, 10)')).toBeNull()
    expect(placeText({ address: 'Somewhere', lat: 10, lng: 181 })).toBeNull()
    expect(placeText({ address: 'Somewhere', lat: 10 })).toBeNull()
    expect(placeText({ address: 'Somewhere', lat: '10', lng: '20' })).toBeNull()
    expect(placeText({ address: '  ' })).toBeNull()
    expect(placeText('x'.repeat(501))).toBeNull()
    expect(placeText(42)).toBeNull()
  })
})
