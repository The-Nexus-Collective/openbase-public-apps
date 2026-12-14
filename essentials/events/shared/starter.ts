import type { DocNode, PageDoc } from './doc'

export const THEMES = ['alpine', 'bloom', 'midnight', 'citrus'] as const
export type Theme = (typeof THEMES)[number]

const WORDS = {
  en: { register: 'Reserve', about: 'About the event', seat: 'Registration', lost: 'Already reserved?', by: 'Hosted by' },
  de: { register: 'Reservieren', about: 'Über die Veranstaltung', seat: 'Anmeldung', lost: 'Schon reserviert?', by: 'Veranstaltet von' },
  pl: { register: 'Zarezerwuj', about: 'O wydarzeniu', seat: 'Zapisy', lost: 'Masz już rezerwację?', by: 'Organizator' },
  nb: { register: 'Reserver', about: 'Om arrangementet', seat: 'Påmelding', lost: 'Allerede reservert?', by: 'Arrangert av' },
} as const

const PALETTE = {
  alpine: ['#f6f5ed', '#162f28', '#53635b', '#164f40', '#dedfd2', '#ffffff', 'fraunces'],
  bloom: ['#f2f3ff', '#19204b', '#565b78', '#2933ad', '#dadcf1', '#ffffff', 'bricolage'],
  midnight: ['#15111d', '#fbf7ff', '#c4b8ce', '#a32167', '#45374d', '#241c2f', 'space-grotesk'],
  citrus: ['#fff5dc', '#2b2118', '#655440', '#9d360c', '#ead8b1', '#fffdf8', 'playfair'],
} as const

function styles(theme: Theme) {
  const [bg, text, muted, accent, border, surface, font] = PALETTE[theme]
  return `
:root{--ev-error:${theme === 'midnight' ? '#ffa9b2' : '#aa2518'};--ev-bg:${bg};--ev-text:${text};--ev-muted:${muted};--ev-accent:${accent};--ev-accent-text:#ffffff;--ev-border:${border};--ev-surface:${surface};--ev-field-bg:${surface};--ev-field-text:${text};--ev-radius:14px;--ev-font-heading:var(--ev-font-${font});--ev-font-body:var(--ev-font-dm-sans)}
.invitation{max-width:1120px;padding:clamp(22px,5vw,68px) 36px 64px;margin:auto;display:grid;grid-template-columns: minmax(0, .9fr) minmax(0, 1fr);gap:clamp(32px,6vw,80px);align-items:start}
.poster{position:sticky;top:24px}
@media(max-height:700px){.poster{position:static}}
.ev-cover{width:100%;aspect-ratio:1;border-radius:24px;box-shadow:0 12px 32px -16px #281a0755;background-color:var(--ev-border);background-size:cover;background-position:center}
.host{display:grid;gap:3px;margin:22px 4px 0;font-weight:650;font-size:18px}
.host small,.about h2,.venue .ev-fact-address,.schedule .ev-fact-time{font:500 15px/1.5 var(--ev-font-body);color:var(--ev-muted)}
.host:has(.ev-fact-organizer:empty),.about:has(.ev-fact-summary:empty),.venue:not(:has(.ev-map)):has(.ev-fact-venue:empty),.tagline:has(:empty){display:none}
.intro h1{font-size:clamp(40px,5vw,68px);font-weight:600;line-height:1.04;letter-spacing:-.042em;margin:0 0 16px}
.tagline{font-size:clamp(17px,1.5vw,21px);line-height:1.45;color:var(--ev-muted)}
.info{display:grid;gap:18px;margin:26px 0}
.schedule,.venue{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:0 14px;align-items:center;font-weight:650;font-size:17px}
.schedule:before,.venue:before{content:"";grid-row:1/3;align-self:start;background:var(--ev-text);mask:var(--icon-calendar) center/23px no-repeat;width:44px;height:44px}
.venue:before{mask-image:var(--icon-pin)}
.info .ev-fact{grid-column:2}
.venue .ev-map{grid-column:3;grid-row:1/3;font-size:13px;text-underline-offset:3px}
.ev-fact-address:empty{display:none}
.booking{border-radius:20px;background:var(--ev-surface);border:1px solid var(--ev-border);box-shadow:0 4px 16px #24140005;overflow:hidden}
.booking>h2{font:650 18px var(--ev-font-body);letter-spacing:-.02em;padding:18px 24px;border-bottom:1px solid var(--ev-border);margin:0}
.booking:has(.ev-result) h2,.booking:has(.ev-form-title) h2{display:none}
.booking .ev-form{padding:22px 24px;gap:18px;max-width:none}
.booking .ev-row{grid-template-columns:repeat(auto-fit,minmax(min(100%,165px),1fr))}
.booking .ev-label{font-size:14px}
.booking .ev-input{padding:12px;border-radius:10px;font-size:16px}
.booking .ev-button,.jump{padding:14px 20px;border-radius:12px;min-height:48px}
.ev-check{font-size:14px;align-items:flex-start;color:var(--ev-muted)}
.ev-check input{flex-shrink:0;margin:1px 0 0}
.ev-status:empty{display:none}
.ev-ticket{background:transparent}
.ev-form .ev-tickets:not([role]) .ev-ticket{border:0;border-bottom:1px dashed var(--ev-border);border-radius:0;padding:0 0 16px}
.ev-ticket-avail,.ev-ticket-desc{font-size:14px}
.ev-ticket-price{white-space:normal}
.about{margin-top:32px;line-height:1.65}
.about h2{margin-bottom:10px;border-bottom:1px solid var(--ev-border);padding-bottom:10px}
.about p{white-space:pre-line}
.recover{font-size:15px;margin-top:22px}
.recover summary{cursor:pointer;font-weight:600;color:var(--ev-muted);padding:10px 0}
.recover .ev-resend{padding:12px 0}
.jump{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;background:var(--ev-accent);color:#fff;font-weight:650}
.poster .jump{display:flex;margin-top:18px}
@media(min-width:761px){.poster .jump{background:transparent;color:var(--ev-accent);border:1px solid var(--ev-border)}.midnight .poster .jump{color:var(--ev-text)}.poster .jump:hover{background:var(--ev-surface)}}
.about .jump{background:none;color:var(--ev-text);text-decoration:underline;text-underline-offset:4px;padding:0}
.invitation:has(.ev-result,.ev-notice) .jump,.invitation:has(.ev-pass) .recover{display:none}
@media(max-width:760px){
.invitation{grid-template-columns:minmax(0,1fr);gap:24px;padding:12px 20px 52px;max-width:560px}
.poster{position:static;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:16px}
.ev-cover{grid-column:1/-1;aspect-ratio:1.6;border-radius:18px}
.host{font-size:16px;margin:0}.host small{font-size:13px}
.poster .jump{margin:0;grid-column:2;max-width:46vw;text-align:center;padding:11px 16px}
.intro h1{font-size:clamp(36px,10vw,50px)}
.schedule,.venue{grid-template-columns:44px minmax(0,1fr);gap:0 12px;font-size:16px}
.venue .ev-map{grid-column:2;grid-row:auto;margin-top:3px}
.booking .ev-form,.booking>h2{padding:18px}
}
`.trim()
}

export function themeOf(doc?: PageDoc | null): Theme | undefined {
  const first = doc?.body[0]
  return first && typeof first !== 'string' && 't' in first ? THEMES.find(name => first.c === `invitation ${name}`) : undefined
}

/** A theme is a versioned design. Applying it keeps the original response contract. */
export function starterDoc(language: string, theme: Theme = 'alpine'): PageDoc {
  const w = WORDS[(language as keyof typeof WORDS) in WORDS ? (language as keyof typeof WORDS) : 'en']
  const reserve: DocNode = { t: 'a', c: 'jump', a: { href: '#register' }, k: [w.register] }
  return {
    v: 1,
    css: styles(theme),
    form: { questions: [] },
    body: [{
      t: 'main', c: `invitation ${theme}`, k: [
        { t: 'aside', c: 'poster', k: [
          { s: 'cover', c: theme },
          { t: 'div', c: 'host', k: [{ t: 'small', k: [w.by] }, { s: 'fact', f: 'organizer' }] },
          reserve,
        ] },
        { t: 'article', c: 'intro', k: [
          { t: 'h1', k: [{ s: 'fact', f: 'title' }] },
          { t: 'p', c: 'tagline', k: [{ s: 'fact', f: 'tagline' }] },
          { t: 'div', c: 'info', k: [
            { t: 'div', c: 'schedule', k: [{ s: 'fact', f: 'date' }, { s: 'fact', f: 'time' }] },
            { t: 'div', c: 'venue', k: [{ s: 'fact', f: 'venue' }, { s: 'fact', f: 'address' }, { s: 'map' }] },
          ] },
          { t: 'section', c: 'booking', id: 'register', k: [{ t: 'h2', k: [w.seat] }, { s: 'registration' }] },
          { t: 'details', c: 'recover', k: [{ t: 'summary', k: [w.lost] }, { s: 'resend' }] },
          { t: 'section', c: 'about', k: [{ t: 'h2', k: [w.about] }, { t: 'p', k: [{ s: 'fact', f: 'summary' }] }, reserve] },
        ] },
      ],
    }],
  }
}
