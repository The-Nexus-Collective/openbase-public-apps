import { describe, expect, it } from 'vitest'
import { EMBED_FRAMES, embedOf } from '../shared/blocks/embeds'

const src = (url: string) => embedOf(url)?.src ?? null

describe('embeds from share links', () => {
  it('turns the share links of every known provider into its official embed address', () => {
    expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m5s')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=65')
    expect(src('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(src('https://m.youtube.com/shorts/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(src('https://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871')
    expect(src('https://vimeo.com/76979871/abc123def0')).toBe('https://player.vimeo.com/video/76979871?h=abc123def0')
    expect(src('https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184')).toBe('https://www.loom.com/embed/0281766fa2d04bb788eaf19e65135184')
    expect(src('https://www.figma.com/design/AbCdEf0123456789/Depot-map?node-id=1-2&t=x')).toBe(
      `https://www.figma.com/embed?embed_host=openpages&url=${encodeURIComponent('https://www.figma.com/design/AbCdEf0123456789?node-id=1-2')}`,
    )
    expect(src('https://www.google.com/maps/place/Oslo+S/@59.9111,10.7528,15z')).toBe('https://maps.google.com/maps?q=Oslo%20S&z=15&output=embed')
    expect(src('https://www.google.com/maps/@59.9111,10.7528,12z')).toBe('https://maps.google.com/maps?q=59.9111%2C10.7528&z=12&output=embed')
    expect(src('https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d1999')).toBe('https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d1999')
    expect(src('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit?usp=sharing')).toBe('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/preview')
    expect(src('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=0')).toBe('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/preview')
    expect(src('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit')).toBe('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/embed')
    expect(src('https://docs.google.com/document/d/e/2PACX-1vAbCdEfGhIjKl/pub')).toBe('https://docs.google.com/document/d/e/2PACX-1vAbCdEfGhIjKl/pub?embedded=true')
    expect(src('https://codepen.io/ada/pen/xYzAbC')).toBe('https://codepen.io/ada/embed/xYzAbC?default-tab=result')
    expect(src('https://miro.com/app/board/uXjVOabc123=/')).toBe('https://miro.com/app/live-embed/uXjVOabc123=/')
    expect(src('https://open.spotify.com/intl-de/track/4uLU6hMCjMI75M1A2tKUQC?si=x')).toBe('https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC')
    expect(embedOf('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')?.provider).toBe('Spotify')
    expect(src('https://x.com/openbase/status/1857000000000000000?s=20')).toBe('https://platform.twitter.com/embed/Tweet.html?id=1857000000000000000&dnt=true')
    expect(src('https://twitter.com/openbase/status/1857000000000000000')).toBe('https://platform.twitter.com/embed/Tweet.html?id=1857000000000000000&dnt=true')
    expect(src('https://acme.typeform.com/to/AbC123xy')).toBe('https://form.typeform.com/to/AbC123xy')
    expect(src('https://tally.so/r/w4Ab9z')).toBe('https://tally.so/embed/w4Ab9z?transparentBackground=1')
    expect(src('https://gist.github.com/octocat/6cad326836d38bd3a7ae')).toBe('https://gist.github.com/octocat/6cad326836d38bd3a7ae.pibb')
    expect(src('https://excalidraw.com/#json=AbCdEfGhIjKlMn,OpQrStUvWxYz_-12')).toBe('https://excalidraw.com/#json=AbCdEfGhIjKlMn,OpQrStUvWxYz_-12')
    expect(src('https://whimsical.com/onboarding-flow-Kw8xSgZtmQ8F4NeKcvkjD')).toBe('https://whimsical.com/embed/Kw8xSgZtmQ8F4NeKcvkjD')
    expect(src('https://whimsical.com/acme/onboarding-flow-Kw8xSgZtmQ8F4NeKcvkjD')).toBe('https://whimsical.com/embed/Kw8xSgZtmQ8F4NeKcvkjD')
    expect(src('https://pitch.com/public/0F0A8B3C-1234-4ABC-9DEF-123456789ABC')).toBe('https://pitch.com/embed/0f0a8b3c-1234-4abc-9def-123456789abc')
    expect(src('https://app.hex.tech/acme/app/3c2f5d8e-1a2b-4c3d-9e8f-0123456789ab/latest')).toBe('https://app.hex.tech/acme/app/3c2f5d8e-1a2b-4c3d-9e8f-0123456789ab/latest?embedded=true')
    expect(src('https://app.amplitude.com/analytics/share/7f1e2d3c4b5a')).toBe('https://app.amplitude.com/analytics/share/embed/7f1e2d3c4b5a')
  })

  it('only ever frames an origin the app declares for its canvas', () => {
    const links = [
      'https://youtu.be/dQw4w9WgXcQ',
      'https://vimeo.com/76979871',
      'https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184',
      'https://www.figma.com/file/AbCdEf0123456789/x',
      'https://www.google.com/maps/place/Oslo',
      'https://www.google.com/maps/embed?pb=!1m18',
      'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit',
      'https://codepen.io/ada/pen/xYzAbC',
      'https://miro.com/app/board/uXjVOabc123=/',
      'https://open.spotify.com/album/4uLU6hMCjMI75M1A2tKUQC',
      'https://x.com/openbase/status/1857000000000000000',
      'https://acme.typeform.com/to/AbC123xy',
      'https://tally.so/r/w4Ab9z',
      'https://gist.github.com/octocat/6cad326836d38bd3a7ae',
      'https://excalidraw.com/#json=AbCdEfGhIjKlMn,OpQrStUvWxYz_-12',
      'https://whimsical.com/onboarding-flow-Kw8xSgZtmQ8F4NeKcvkjD',
      'https://pitch.com/public/0f0a8b3c-1234-4abc-9def-123456789abc',
      'https://app.hex.tech/acme/app/3c2f5d8e-1a2b-4c3d-9e8f-0123456789ab/latest',
      'https://app.amplitude.com/analytics/share/7f1e2d3c4b5a',
    ]
    const used = new Set(links.map((l) => new URL(embedOf(l)!.src).origin))
    expect([...used].sort()).toEqual([...EMBED_FRAMES].sort())
  })

  it('refuses unknown hosts, look-alike hosts, other schemes and malformed ids', () => {
    for (const url of [
      'https://example.org/watch?v=dQw4w9WgXcQ',
      'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
      'https://evilyoutube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ"onload="x',
      'javascript:alert(1)//https://youtu.be/dQw4w9WgXcQ',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://youtu.be/dQw4w9WgXcQ',
      'https://user:pass@youtu.be/dQw4w9WgXcQ',
      'https://youtu.be:8443/dQw4w9WgXcQ',
      'https://vimeo.com/channels/staff',
      'https://www.loom.com/share/not-a-loom-id',
      'https://www.figma.com/community/file/123',
      'https://docs.google.com/forms/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/viewform',
      'https://docs.google.com/document/d/../../evil/edit',
      'https://codepen.io/ada/pen/../../evil',
      'https://miro.com/app/dashboard/',
      'https://open.spotify.com/user/someone',
      'https://www.google.com/search?q=maps',
      'https://www.google.com/maps/embed',
      'https://whimsical.com/pricing',
      'https://whimsical.com/a/b/onboarding-flow-Kw8xSgZtmQ8F4NeKcvkjD',
      'https://pitch.com/v/launch-deck',
      'https://app.hex.tech/acme/projects/3c2f5d8e',
      'https://app.amplitude.com/analytics/acme/chart/abc123',
      'https://x.com/openbase/likes',
      'https://x.com.evil.example/openbase/status/1857000000000000000',
      'https://typeform.com.evil.example/to/AbC123xy',
      'https://tally.so/forms/w4Ab9z',
      'https://gist.github.com/octocat',
      'https://gist.github.com/octocat/6cad326836d38bd3a7ae/raw',
      'https://gist.github.com.evil.example/octocat/6cad326836d38bd3a7ae',
      'https://excalidraw.com/#room=AbCdEfGhIjKlMn,OpQrStUvWxYz_-12',
      'https://excalidraw.com/evil#json=AbCdEfGhIjKlMn,OpQrStUvWxYz_-12',
      ' https://youtu.be/dQw4w9WgXcQ x',
      '',
      `https://youtu.be/${'a'.repeat(3000)}`,
    ]) {
      expect(embedOf(url), url).toBeNull()
    }
  })

  it('only ever points the frame at the provider it recognised', () => {
    const found = embedOf('https://www.google.com/maps/place/"><script>alert(1)</script>')
    expect(found?.src.startsWith('https://maps.google.com/maps?q=')).toBe(true)
    expect(found?.src).not.toMatch(/[<>"]/)
    expect(src('https://www.google.com/maps/embed?pb=<script>')).toBe('https://www.google.com/maps/embed?pb=%3Cscript%3E')
  })
})
