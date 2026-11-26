import { describe, expect, it } from 'vitest'
import { bannerHtml } from '../server/pages'
import { bannerOf, homeRedirect } from '../server/site'

describe('the published site on its domain', () => {
  const site = { domain: 'www.example.com', home: 'welcome' }

  it('opens the home page at the root of its own domain only', () => {
    expect(homeRedirect({ path: '/', url: 'https://www.example.com/' }, site)).toBe('/p/welcome')
    expect(homeRedirect({ path: '/', url: 'https://acme.apps.openbase.one/' }, site)).toBeNull()
    expect(homeRedirect({ path: '/p/other', url: 'https://www.example.com/p/other' }, site)).toBeNull()
    expect(homeRedirect({ path: '/', url: 'https://www.example.com/' }, { domain: 'www.example.com', home: null })).toBeNull()
    expect(homeRedirect({ path: '/', url: 'https://www.example.com/' }, null)).toBeNull()
  })

  it('writes the banner escaped, with its link', () => {
    expect(bannerHtml(bannerOf({ banner: 'Jobs <here>', bannerLink: 'https://example.com/?a=1&b="2"' }))).toBe('<p class="site-banner"><a href="https://example.com/?a=1&amp;b=&quot;2&quot;">Jobs &lt;here&gt;</a></p>')
    expect(bannerHtml(bannerOf({ banner: 'Plain', bannerLink: null }))).toBe('<p class="site-banner">Plain</p>')
    expect(bannerHtml(bannerOf({ banner: null }))).toBe('')
  })
})
