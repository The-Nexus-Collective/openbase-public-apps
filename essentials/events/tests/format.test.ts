import { describe, expect, it } from 'vitest'
import { csvCell } from '../server/csv'
import { cleanCss, cleanDoc, safeHref } from '../shared/doc'
import { renderPage } from '../shared/render'
import { starterDoc, THEMES, themeOf } from '../shared/starter'
import { publicEventUrl } from '../shared/settings'
import { model } from './landing-model'

describe('the page format', () => {
  it('keeps links to anchors, the web, mail and phone only', () => {
    expect(safeHref('#register')).toBe('#register')
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a')
    expect(safeHref('mailto:hi@example.com')).toBe('mailto:hi@example.com')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,<b>')).toBeNull()
    expect(safeHref('//evil.example')).toBeNull()
  })

  it('takes imports, foreign urls, escapes and expressions out of the css', () => {
    const css = cleanCss('@import "x.css"; @font-face{src:url(a.woff)} a{background:url(https://evil.example/x.png);color:red} b{width:expression(alert(1))} c{content:"\\3c"}')
    expect(css).not.toMatch(/@import|@font-face|evil\.example|expression|\\/)
    expect(css).toContain('color:red')
    expect(cleanCss('a{background:url(asset:0b9f5a54-1b8e-4c1b-9f3e-0d7a1e2b3c4d)}')).toContain('url(asset:0b9f5a54-1b8e-4c1b-9f3e-0d7a1e2b3c4d)')
  })

  it('draws unknown elements as plain containers, drops handlers and always has the reservation form', () => {
    const { doc, issues } = cleanDoc({ css: '', body: [{ t: 'script', k: ['alert(1)'] }, { t: 'iframe', a: { src: 'https://x' } }, { t: 'p', a: { onmouseover: 'x()', style: 'color:red' }, k: ['hi'] }], form: {} })
    expect(JSON.stringify(doc)).not.toMatch(/"t":"(script|iframe)"|onmouseover|"src"/)
    expect(doc.body.at(-1)).toMatchObject({ id: 'register', k: [{ s: 'registration' }] })
    expect(issues.length).toBeGreaterThan(0)
  })

  it('keeps reserved and duplicate question ids out of the form', () => {
    const { doc } = cleanDoc({ body: [{ s: 'registration' }], form: { questions: [{ id: 'email', label: 'E', type: 'text' }, { id: 'diet', label: 'Diet', type: 'select', options: ['A'] }, { id: 'diet', label: 'Again', type: 'text' }, { id: 'pick', label: 'Pick', type: 'select', options: [] }] } })
    expect(doc.form.questions.map((q) => q.id)).toEqual(['diet'])
  })
})

describe('the renderer', () => {
  it('escapes event text and draws the form, tickets and facts', () => {
    const { html } = renderPage(model(), { mode: 'static', fileUrl: (id) => `/f/${id}` })
    expect(html).toContain('Night &lt;of&gt; Lights')
    expect(html).not.toContain('Night <of> Lights')
    expect(html).toContain('ev-registration')
    expect(html).toContain('Admission')
  })

  it('shows a picture from the file its asset points to', () => {
    const asset = '0b9f5a54-1b8e-4c1b-9f3e-0d7a1e2b3c4d'
    const file = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
    const { doc } = cleanDoc({
      css: `.band{background:url(asset:${asset})}`,
      body: [{ t: 'img', a: { asset, alt: 'Hall' } }, { t: 'div', a: { style: `background:url(asset:${asset})` } }, { s: 'registration' }],
    })
    const page = { ...model(doc), assets: { [asset]: { file, contentType: 'image/png' } } }
    const { html, css } = renderPage(page, { mode: 'live', fileUrl: (id) => `/f/${id}` })
    expect(html).toContain(`src="/f/${file}"`)
    expect(html).toContain(`url(&#39;/f/${file}&#39;)`)
    expect(css).toContain(`url("/f/${file}")`)
    expect(html + css).not.toContain(`/f/${asset}`)
  })

  it('never draws a script, whatever the page holds', () => {
    const { doc } = cleanDoc({ css: '</style><script>alert(1)</script>', body: [{ t: 'p', k: ['<script>alert(1)</script>'] }, { s: 'registration' }] })
    const { html, css } = renderPage(model(doc), { mode: 'live', fileUrl: (id) => id })
    expect(html).not.toMatch(/<script/i)
    expect(css).not.toMatch(/<\/?style|<script/i)
  })

  it('writes formula-like CSV cells as text', () => {
    expect(csvCell('=1+1')).toBe("'=1+1")
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell(true)).toBe('yes')
  })
})

describe('the public event link', () => {
  const base = 'https://app.example.org/events/'
  it('uses the connected address including its path, with the app address as fallback', () => {
    expect(publicEventUrl('https://events.example.org/de/', base, 'night')).toBe('https://events.example.org/de/e/night')
    for (const setting of [null, 'https://', 'http://host', 'javascript:alert(1)']) {
      expect(publicEventUrl(setting, base, 'night')).toBe('https://app.example.org/events/e/night')
    }
  })
})

it('keeps every theme editable and gives an uploaded cover precedence', () => {
  for (const theme of THEMES) {
    const {doc,issues} = cleanDoc(starterDoc('pl',theme))
    expect(issues).toEqual([])
    expect(themeOf(doc)).toBe(theme)
    const page = model(doc)
    page.event.cover = 'photo'
    const {html} = renderPage(page,{mode:'live',fileUrl:id => '/files/'+id})
    expect(html).toContain('src="/files/photo"')
    expect(html.match(/>Admission</g)).toHaveLength(1)
  }
})
