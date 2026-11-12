import type { DocNode, PageDoc } from './doc'

const WORDS = {
  en: { register: 'Reserve', about: 'About the event', seat: 'Save your seat', seatText: 'Reserving takes a minute. You get a confirmation with your code by mail.', when: 'When', where: 'Where', lost: 'Already reserved?', by: 'Organized by' },
  de: { register: 'Reservieren', about: 'Worum es geht', seat: 'Sichere dir deinen Platz', seatText: 'Die Reservierung dauert eine Minute. Die Bestätigung mit deinem Code kommt per Mail.', when: 'Wann', where: 'Wo', lost: 'Schon reserviert?', by: 'Veranstaltet von' },
  pl: { register: 'Zarezerwuj', about: 'O wydarzeniu', seat: 'Zarezerwuj miejsce', seatText: 'Rezerwacja zajmuje minutę. Potwierdzenie z kodem przyjdzie e-mailem.', when: 'Kiedy', where: 'Gdzie', lost: 'Masz już rezerwację?', by: 'Organizator' },
  nb: { register: 'Reserver', about: 'Om arrangementet', seat: 'Sikre deg en plass', seatText: 'Reservasjonen tar et minutt. Du får bekreftelsen med koden din på e-post.', when: 'Når', where: 'Hvor', lost: 'Allerede reservert?', by: 'Arrangert av' },
} as const

const CSS = `
:root{--ev-bg:#0b0a16;--ev-text:#f5f3ff;--ev-muted:#b3aed3;--ev-accent:#8b5cf6;--ev-accent-text:#ffffff;--ev-surface:#16142a;--ev-border:#2c2950;--ev-field-bg:#100e20;--ev-radius:16px;--ev-font-heading:var(--ev-font-space-grotesk);--ev-font-body:var(--ev-font-inter)}
.hero{position:relative;overflow:hidden;padding:clamp(20px,4vw,40px) clamp(20px,6vw,80px) clamp(64px,10vw,140px);background:radial-gradient(1200px 600px at 10% -10%,rgba(139,92,246,.45),transparent 60%),radial-gradient(900px 500px at 100% 10%,rgba(34,211,238,.28),transparent 60%),var(--ev-bg)}
.nav{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:clamp(48px,9vw,120px)}
.brand{font-family:var(--ev-font-heading);font-weight:700;letter-spacing:-.01em}
.pill{display:inline-flex;align-items:center;gap:8px;padding:10px 18px;border-radius:999px;background:var(--ev-accent);color:var(--ev-accent-text);font-weight:650;text-decoration:none;transition:transform .2s ease,box-shadow .2s ease;box-shadow:0 10px 30px -10px rgba(139,92,246,.8)}
.pill:hover{transform:translateY(-2px)}
.ghost{background:transparent;border:1px solid var(--ev-border);box-shadow:none;color:var(--ev-text)}
.kicker{display:inline-block;font-size:.8rem;letter-spacing:.14em;text-transform:uppercase;color:var(--ev-muted);margin-bottom:18px}
.title{font-size:clamp(2.6rem,8vw,6.5rem);letter-spacing:-.035em;font-weight:700;max-width:14ch;margin:0 0 20px;background:linear-gradient(120deg,#fff 30%,#c4b5fd 70%,#67e8f9);-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{font-size:clamp(1.1rem,2vw,1.45rem);color:var(--ev-muted);max-width:52ch;margin-bottom:32px}
.facts{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:40px}
.fact{display:grid;gap:2px;padding:14px 18px;border:1px solid var(--ev-border);border-radius:14px;background:rgba(22,20,42,.6);backdrop-filter:blur(8px)}
.fact small{color:var(--ev-muted);text-transform:uppercase;letter-spacing:.1em;font-size:.7rem}
.actions{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:48px}
.band{padding:clamp(56px,9vw,120px) clamp(20px,6vw,80px)}
.inner{max-width:1100px;margin:0 auto}
.split{display:grid;gap:clamp(32px,6vw,80px);grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start}
.band h2{font-size:clamp(2rem,4.5vw,3.4rem);letter-spacing:-.025em}
.muted{color:var(--ev-muted);font-size:1.1rem}
.surface{background:var(--ev-surface);border-top:1px solid var(--ev-border);border-bottom:1px solid var(--ev-border)}
.card{background:var(--ev-bg);border:1px solid var(--ev-border);border-radius:24px;padding:clamp(20px,4vw,36px);box-shadow:0 30px 80px -40px rgba(0,0,0,.8)}
.footer{padding:48px clamp(20px,6vw,80px);color:var(--ev-muted);display:grid;gap:20px}
.footer .inner{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap;align-items:flex-end;width:100%}
.ev-countdown .ev-cd-num{color:var(--ev-text)}
@keyframes rise{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
.title,.lead,.facts,.actions{animation:rise .8s cubic-bezier(.2,.7,.2,1) both}
.lead{animation-delay:.08s}.facts{animation-delay:.16s}.actions{animation-delay:.24s}
`

/** The page every new event starts with, before anyone asked the designer for anything. */
export function starterDoc(language: string): PageDoc {
  const w = WORDS[(language as keyof typeof WORDS) in WORDS ? (language as keyof typeof WORDS) : 'en']
  const fact = (label: string, f: 'date' | 'time' | 'venue'): DocNode => ({ t: 'div', c: 'fact', k: [{ t: 'small', k: [label] }, { s: 'fact', f }] })
  return {
    v: 1,
    css: CSS.trim(),
    form: { questions: [] },
    body: [
      {
        t: 'header',
        c: 'hero',
        k: [
          { t: 'nav', c: 'nav', k: [{ s: 'fact', f: 'title', c: 'brand' }, { t: 'a', c: 'pill', a: { href: '#register' }, k: [w.register] }] },
          { t: 'span', c: 'kicker', k: [{ s: 'fact', f: 'date' }] },
          { t: 'h1', c: 'title', k: [{ s: 'fact', f: 'title' }] },
          { t: 'p', c: 'lead', k: [{ s: 'fact', f: 'tagline' }] },
          { t: 'div', c: 'facts', k: [fact(w.when, 'date'), fact(' ', 'time'), fact(w.where, 'venue')] },
          { t: 'div', c: 'actions', k: [{ t: 'a', c: 'pill', a: { href: '#register' }, k: [w.register] }, { s: 'map', c: 'pill ghost' }] },
          { s: 'countdown' },
        ],
      },
      { t: 'section', c: 'band', k: [{ t: 'div', c: 'inner', k: [{ t: 'h2', k: [w.about] }, { t: 'p', c: 'muted', k: [{ s: 'fact', f: 'summary' }] }] }] },
      {
        t: 'section',
        id: 'register',
        c: 'band surface',
        k: [
          {
            t: 'div',
            c: 'inner split',
            k: [
              { t: 'div', k: [{ t: 'h2', k: [w.seat] }, { t: 'p', c: 'muted', k: [w.seatText] }, { s: 'tickets' }] },
              { t: 'div', c: 'card', k: [{ s: 'registration' }] },
            ],
          },
        ],
      },
      {
        t: 'footer',
        c: 'footer',
        k: [
          {
            t: 'div',
            c: 'inner',
            k: [
              { t: 'div', k: [{ t: 'small', k: [w.by] }, { t: 'div', k: [{ s: 'fact', f: 'organizer' }] }] },
              { t: 'div', k: [{ t: 'strong', k: [w.lost] }, { s: 'resend' }] },
            ],
          },
        ],
      },
    ],
  }
}
