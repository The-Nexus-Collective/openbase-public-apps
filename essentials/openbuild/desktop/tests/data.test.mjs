import { describe, test } from 'node:test'
import { expect, plugin } from './expect.mjs'

const { dataOf, emptyApps, flowsOf, waitsFor, withNote } = plugin('./data')

const products = { contract: 'product@1', label: { en: 'Products', de: 'Produkte', nb: 'Produkter' } }
const flow = (more) => ({ slug: 'stock', name: 'Stock', live: true, empty: false, shows: [products], sends: [], ...more })
const website = (flows, more) => ({ slug: 'shop', site: { usesApps: true, ...more }, flows })

describe('which data a preview shows', () => {
  test('an app is always tried with test data, whatever was chosen', () => {
    expect(dataOf({ slug: 'stock', app: {} }, 'real')).toBe('test')
  })

  test('a website starts with test data and shows real data once the person wants them', () => {
    expect([dataOf(website([flow()])), dataOf(website([flow()]), 'real')]).toEqual(['test', 'real'])
  })

  test('real data wait for the apps the website shows, not for those it only sends to', () => {
    const shop = website([flow({ live: false }), flow({ name: 'Orders', live: false, shows: [], sends: [products] })])
    expect([dataOf(shop, 'real'), waitsFor(shop)]).toEqual(['test', ['Stock']])
  })

  test('a website without apps has no choice', () => {
    expect(dataOf(website([], { usesApps: false }), 'real')).toBe(undefined)
  })

  test('an older platform tells only of the websites that call apps', () => {
    expect(dataOf({ slug: 'shop', site: { callsApps: true } })).toBe('test')
  })
})

describe('what flows where', () => {
  test('is said per app, in the person’s language', () => {
    const shop = website([flow({ sends: [{ contract: 'order@1', label: {} }] })])
    expect(flowsOf(shop, 'no')).toEqual([
      { key: 'parts.shows', args: { what: 'Produkter', app: 'Stock' } },
      { key: 'parts.sends', args: { what: 'order@1', app: 'Stock' } },
    ])
    expect(flowsOf(shop, 'fr')[0].args.what).toBe('Products')
  })

  test('only a live app is empty: one that never went live is told by its status', () => {
    const shop = website([flow({ empty: true }), flow({ name: 'Photos', live: false, empty: true })])
    expect(emptyApps(shop).map((one) => one.name)).toEqual(['Stock'])
  })
})

test('the note on the page is switched by its address, which keeps the rest', () => {
  expect(withNote('https://s.example/a?t=1', 'off')).toBe('https://s.example/a?t=1&openbase_note=off')
  expect(withNote('https://s.example/a?openbase_note=off', 'no')).toBe('https://s.example/a?openbase_note=nb')
  expect(withNote(undefined, 'off')).toBe(undefined)
})
