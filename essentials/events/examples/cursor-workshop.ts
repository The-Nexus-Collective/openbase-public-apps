import type { DocNode, PageDoc } from '../shared/doc'

/**
 * A page at the level the designer agent aims for: a one-day workshop for
 * German mid-sized companies on building software with Cursor, built for
 * conversion. Only the page format of the app: elements, CSS and slots.
 * Quotes and numbers are examples to replace with real ones.
 */

type Kids = DocNode | DocNode[]
const el = (t: string, c?: string, k?: Kids, a?: Record<string, string>): DocNode => ({ t, ...(c ? { c } : {}), ...(a ? { a } : {}), ...(k === undefined ? {} : { k: Array.isArray(k) ? k : [k] }) })
const fact = (f: 'date' | 'time' | 'venue' | 'seatsLeft' | 'datetime', c?: string): DocNode => ({ s: 'fact', f, ...(c ? { c } : {}) })
const icon = (d: string): DocNode => ({ t: 'svg', c: 'ico', a: { viewbox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'aria-hidden': 'true' }, k: [{ t: 'path', a: { d, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } }] })
const CHECK = 'M5 12.5l4.2 4.2L19 7'
const ARROW = 'M5 12h14M13 6l6 6-6 6'

const code = (n: number, ...parts: Array<[string, string] | string>): DocNode =>
  el('div', 'ln', [el('span', 'ln-n', String(n)), ...parts.map((p) => (typeof p === 'string' ? p : el('span', p[0], p[1])))])

const editor = el('div', 'ed', [
  el('div', 'ed-bar', [el('span', 'dot'), el('span', 'dot'), el('span', 'dot'), el('span', 'ed-title', 'angebote — Cursor')]),
  el('div', 'ed-body', [
    el('div', 'ed-tree', [
      el('span', 'tr-h', 'ANGEBOTE'),
      el('span', 'tr', '▸ daten'),
      el('span', 'tr on', 'preisliste.ts'),
      el('span', 'tr', 'angebot.tsx'),
      el('span', 'tr', 'export-pdf.ts'),
      el('span', 'tr', 'kunden.csv'),
    ]),
    el('div', 'ed-code', [
      code(1, ['k', 'export function '], ['f', 'angebot'], '(kunde, positionen) {'),
      code(2, '  ', ['k', 'const '], 'netto = positionen.', ['f', 'reduce'], '('),
      code(3, '    (s, p) => s + p.menge * ', ['f', 'preis'], '(p.artikel), ', ['n', '0']),
      code(4, '  )'),
      code(5, '  ', ['k', 'const '], 'rabatt = kunde.rahmenvertrag ? ', ['n', '0.08'], ' : ', ['n', '0']),
      code(6, '  ', ['k', 'return '], '{ netto, rabatt, brutto: netto * ', ['n', '1.19'], ' }'),
      code(7, '}'),
      el('div', 'ai', [
        el('div', 'ai-q', [el('span', 'ai-who', 'Sie'), 'Erstelle aus unserer Preisliste ein Angebot als PDF, mit Rahmenvertragsrabatt.']),
        el('div', 'ai-a', [el('span', 'ai-who', 'Cursor'), el('span', 'ai-ok', '✓'), ' 3 Dateien geändert · Vorschau läuft · 12 Tests grün']),
      ]),
    ]),
  ]),
])

const pain = (title: string, text: string): DocNode => el('li', 'pain', [el('span', 'pain-x', '×'), el('div', undefined, [el('strong', undefined, title), el('p', undefined, text)])])
const gain = (title: string, text: string): DocNode => el('li', 'gain', [icon(CHECK), el('div', undefined, [el('strong', undefined, title), el('p', undefined, text)])])

const project = (tag: string, title: string, text: string, metric: string): DocNode =>
  el('article', 'proj', [el('span', 'proj-tag', tag), el('h3', undefined, title), el('p', undefined, text), el('span', 'proj-m', metric)])

const step = (time: string, title: string, text: string): DocNode => el('li', 'step', [el('time', 'step-t', time), el('div', undefined, [el('h3', undefined, title), el('p', undefined, text)])])

const faq = (q: string, a: string): DocNode => el('details', 'faq', [el('summary', undefined, [q, el('span', 'faq-i', '+', { 'aria-hidden': 'true' })]), el('p', undefined, a)])

const body: DocNode[] = [
  el('header', 'top', [
    el('div', 'wrap top-in', [
      el('a', 'brand', [el('span', 'brand-mark', '⌘'), 'Werkbank', el('span', 'brand-ai', 'KI')], { href: '#top' }),
      el('nav', 'top-nav', [el('a', undefined, 'Programm', { href: '#programm' }), el('a', undefined, 'Ergebnisse', { href: '#ergebnis' }), el('a', undefined, 'FAQ', { href: '#faq' })], { 'aria-label': 'Abschnitte' }),
      el('a', 'btn btn-sm', 'Platz sichern', { href: '#register' }),
    ]),
  ]),

  el('section', 'hero', [
    el('div', 'wrap hero-in', [
      el('div', 'hero-copy', [
        el('p', 'pill', [el('span', 'pill-dot'), 'Praxis-Workshop für den Mittelstand', el('span', 'pill-sep', '·', { 'aria-hidden': 'true' }), fact('seatsLeft')]),
        el('h1', undefined, ['Ihre erste eigene Software. ', el('mark', undefined, 'An einem Tag.')]),
        el('p', 'lead', 'Kein Entwicklerteam, kein Agenturprojekt, keine Vorkenntnisse. Sie bringen einen Prozess aus Ihrem Betrieb mit und bauen ihn mit Cursor live zu einem Werkzeug, das am nächsten Morgen läuft.'),
        el('div', 'cta-row', [
          el('a', 'btn btn-lg', ['Platz sichern', icon(ARROW)], { href: '#register' }),
          el('a', 'btn-ghost', 'Programm ansehen', { href: '#programm' }),
        ]),
        el('ul', 'ticks', [
          el('li', undefined, [icon(CHECK), 'Ohne Programmierkenntnisse']),
          el('li', undefined, [icon(CHECK), 'Höchstens 16 Teilnehmende']),
          el('li', undefined, [icon(CHECK), 'DSGVO-sicher arbeiten']),
        ]),
      ]),
      el('div', 'hero-vis', [editor, el('div', 'float f1', [el('strong', undefined, '6 h'), ' statt 6 Monate']), el('div', 'float f2', [el('strong', undefined, '1'), ' fertiger Prototyp je Team'])]),
    ]),
    el('div', 'wrap facts', [
      el('div', 'fact-c', [el('span', 'fact-l', 'Datum'), fact('date', 'fact-v')]),
      el('div', 'fact-c', [el('span', 'fact-l', 'Zeit'), fact('time', 'fact-v')]),
      el('div', 'fact-c', [el('span', 'fact-l', 'Ort'), fact('venue', 'fact-v')]),
      el('div', 'fact-c', [el('span', 'fact-l', 'Plätze'), fact('seatsLeft', 'fact-v')]),
    ]),
  ]),

  el('section', 'band', [
    el('div', 'wrap band-in', [
      el('p', 'band-q', ['„Wir haben 14 Jahre auf eine Software für unsere Wartungspläne gewartet. ', el('em', undefined, 'Nach dem Workshop hatten wir sie.'), '“']),
      el('p', 'band-who', 'Geschäftsführer, Maschinenbau, 140 Mitarbeitende'),
    ]),
  ]),

  el('section', 'sec', [
    el('div', 'wrap two', [
      el('div', undefined, [
        el('p', 'eyebrow', 'Heute'),
        el('h2', undefined, 'Gute Ideen sterben im IT-Backlog.'),
        el('ul', 'list', [
          pain('Excel mit 40 Reitern', 'Ein Kollege versteht sie noch. Wenn er im Urlaub ist, steht der Prozess.'),
          pain('9 Monate Wartezeit', 'Die IT hat andere Prioritäten, das kleine Werkzeug kommt nie dran.'),
          pain('80.000 € Agenturangebot', 'Für ein Formular, eine Liste und einen PDF-Export.'),
        ]),
      ]),
      el('div', 'after', [
        el('p', 'eyebrow', 'Nach dem Workshop'),
        el('h2', undefined, 'Sie bauen es selbst. Heute.'),
        el('ul', 'list', [
          gain('Vom Problem zur Anwendung', 'Sie beschreiben auf Deutsch, was Sie brauchen. Cursor schreibt den Code, Sie prüfen das Ergebnis.'),
          gain('Sicher statt Schatten-IT', 'Wo Daten liegen dürfen, wie Sie prüfen, was die KI baut, und wann die IT übernimmt.'),
          gain('Ein Werkzeug, das bleibt', 'Sie gehen mit Ihrem eigenen Prototyp nach Hause und wissen, wie Sie ihn weiterbauen.'),
        ]),
      ]),
    ]),
  ]),

  el('section', 'sec sec-alt', [
    el('div', 'wrap', [
      el('div', 'head', [el('p', 'eyebrow', 'Was Teilnehmende gebaut haben'), el('h2', 'ergebnis', 'Echte Werkzeuge aus echten Betrieben.')], undefined),
      el('div', 'projs', [
        project('Vertrieb', 'Angebotsgenerator', 'Preisliste, Rahmenverträge und Rabatte rein, fertiges PDF-Angebot raus.', '45 min → 4 min je Angebot'),
        project('Service', 'Wartungsplaner', 'Maschinen, Intervalle und Techniker, mit Erinnerung per Mail eine Woche vorher.', '0 vergessene Termine'),
        project('Qualität', 'Reklamations-Tracker', 'Fotos vom Handy, Ursache, Maßnahme und Status für das ganze Team.', '1 Liste statt 6 Excel-Dateien'),
      ]),
    ]),
  ], { id: 'ergebnis' }),

  el('section', 'sec', [
    el('div', 'wrap two two-wide', [
      el('div', 'sticky-head', [
        el('p', 'eyebrow', 'Programm'),
        el('h2', undefined, 'Ein Tag. Vom Problem zum Prototyp.'),
        el('p', 'muted', 'Kurze Inputs, lange Praxisphasen. Zwei Trainer gehen von Tisch zu Tisch.'),
        el('a', 'btn', ['Platz sichern', icon(ARROW)], { href: '#register' }),
      ]),
      el('ol', 'steps', [
        step('09:00', 'Das Werkzeug verstehen', 'Wie Cursor arbeitet, was es gut kann und wo Sie hinschauen müssen. Ihr erstes Mini-Tool in 30 Minuten.'),
        step('10:30', 'Ihren Prozess zerlegen', 'Wir übersetzen Ihr Problem in eine klare Beschreibung, die die KI in eine Anwendung umsetzt.'),
        step('12:30', 'Mittagessen', 'Mit Gesprächen über die Projekte der anderen Teilnehmenden.'),
        step('13:15', 'Bauen, prüfen, verbessern', 'Zwei Stunden Praxis an Ihrem eigenen Werkzeug. Daten, Oberfläche, Export.'),
        step('15:45', 'Sicher in den Betrieb', 'Datenschutz, Tests, Übergabe an die IT. Und wie es nach dem Workshop weitergeht.'),
        step('16:45', 'Demo-Runde', 'Jedes Team zeigt, was es gebaut hat.'),
      ]),
    ]),
  ], { id: 'programm' }),

  el('section', 'sec sec-dark', [
    el('div', 'wrap', [
      el('div', 'head', [el('p', 'eyebrow', 'Das nehmen Sie mit'), el('h2', undefined, 'Mehr als ein Seminar-Zertifikat.')]),
      el('div', 'gets', [
        el('div', 'get', [el('span', 'get-n', '01'), el('h3', undefined, 'Ihr Prototyp'), el('p', undefined, 'Der Code gehört Ihnen und läuft auf Ihrem Rechner.')]),
        el('div', 'get', [el('span', 'get-n', '02'), el('h3', undefined, 'Prompt-Handbuch'), el('p', undefined, '40 erprobte Anweisungen für typische Aufgaben im Betrieb.')]),
        el('div', 'get', [el('span', 'get-n', '03'), el('h3', undefined, 'Sicherheits-Checkliste'), el('p', undefined, 'Was Sie prüfen, bevor ein Werkzeug echte Daten sieht.')]),
        el('div', 'get', [el('span', 'get-n', '04'), el('h3', undefined, '30 Tage Begleitung'), el('p', undefined, 'Fragen per Mail und eine Sprechstunde zwei Wochen danach.')]),
      ]),
    ]),
  ]),

  el('section', 'sec', [
    el('div', 'wrap trainer', [
      el('div', 'avatar', 'MK', { 'aria-hidden': 'true' }),
      el('div', undefined, [
        el('p', 'eyebrow', 'Ihr Trainer'),
        el('h2', undefined, 'Markus Keller'),
        el('p', 'lead-d', '15 Jahre Softwareentwicklung, davon 8 als IT-Leiter eines Zulieferers mit 600 Mitarbeitenden. Er kennt beide Seiten: die Fachabteilung, die wartet, und die IT, die nicht hinterherkommt.'),
        el('div', 'stats', [
          el('div', undefined, [el('strong', undefined, '1.200+'), el('span', undefined, 'Teilnehmende')]),
          el('div', undefined, [el('strong', undefined, '4,9 / 5'), el('span', undefined, 'Bewertung')]),
          el('div', undefined, [el('strong', undefined, '92 %'), el('span', undefined, 'nutzen ihr Tool weiter')]),
        ]),
      ]),
    ]),
  ]),

  el('section', 'sec sec-reg', [
    el('div', 'wrap reg', [
      el('div', 'reg-side', [
        el('p', 'eyebrow', 'Anmeldung'),
        el('h2', undefined, 'Sichern Sie sich einen der 16 Plätze.'),
        el('p', 'muted', ['Der nächste Termin: ', fact('datetime'), '.']),
        { s: 'countdown', c: 'cd' },
        el('ul', 'ticks ticks-d', [
          el('li', undefined, [icon(CHECK), 'Bis 14 Tage vorher kostenfrei stornierbar']),
          el('li', undefined, [icon(CHECK), 'Rechnung für Ihr Unternehmen, zzgl. MwSt.']),
          el('li', undefined, [icon(CHECK), 'Laptop mitbringen, alles andere stellen wir']),
        ]),
        el('div', 'guarantee', [el('strong', undefined, 'Ergebnis-Garantie'), el('p', undefined, 'Wenn Sie am Ende des Tages kein lauffähiges Werkzeug haben, zahlen Sie nichts.')]),
      ]),
      el('div', 'reg-card', [{ s: 'registration' }], { id: 'register' }),
    ]),
  ]),

  el('section', 'sec', [
    el('div', 'wrap narrow', [
      el('div', 'head', [el('p', 'eyebrow', 'Häufige Fragen'), el('h2', undefined, 'Bevor Sie sich anmelden.')]),
      faq('Brauche ich Programmierkenntnisse?', 'Nein. Sie müssen Ihren Prozess erklären können. Die meisten Teilnehmenden haben nie eine Zeile Code geschrieben.'),
      faq('Was passiert mit unseren Daten?', 'Im Workshop arbeiten Sie mit Beispieldaten. Wir zeigen, wie Sie Cursor so einstellen, dass kein Code zum Training verwendet wird, und was Sie vor echten Daten prüfen.'),
      faq('Brauche ich eine Cursor-Lizenz?', 'Für den Workshop stellen wir Zugänge. Danach reicht für die meisten Betriebe der Business-Tarif.'),
      faq('Für wen ist der Workshop?', 'Für Geschäftsführung, IT-Leitung und Fachabteilungen, die Ideen haben und nicht länger warten wollen. Am besten kommen Sie zu zweit: jemand mit dem Problem, jemand aus der IT.'),
      faq('Kann ich mein eigenes Projekt mitbringen?', 'Unbedingt. Nach der Anmeldung fragen wir nach Ihrem Prozess und bereiten passende Beispiele vor.'),
    ]),
  ], { id: 'faq' }),

  el('section', 'final', [
    el('div', 'wrap final-in', [
      el('h2', undefined, ['Nächstes Jahr fragen Sie sich, ', el('mark', undefined, 'warum Sie gewartet haben.')]),
      el('a', 'btn btn-lg btn-inv', ['Jetzt Platz sichern', icon(ARROW)], { href: '#register' }),
      el('p', 'final-s', [fact('seatsLeft'), ' · ', fact('date')]),
    ]),
  ]),

  el('footer', 'foot', [el('div', 'wrap foot-in', [el('span', undefined, '© Werkbank KI'), el('a', undefined, 'Kontakt', { href: 'mailto:workshop@example.com' })])]),

  el('a', 'mobile-cta', ['Platz sichern', icon(ARROW)], { href: '#register', 'aria-label': 'Zur Anmeldung' }),
]

const css = `
:root{--ev-bg:#f6f4ee;--ev-text:#16140f;--ev-muted:#59554b;--ev-accent:#3a2be0;--ev-accent-text:#ffffff;--ev-surface:#ffffff;--ev-border:#e3dfd4;--ev-field-bg:#ffffff;--ev-field-text:#16140f;--ev-radius:14px;--ev-font-heading:var(--ev-font-bricolage);--ev-font-body:var(--ev-font-inter);--ink:#121016;--lime:#d7ff3d;--line:rgba(255,255,255,.1)}
.ev-page{font-size:17px;overflow-x:clip}
.wrap{width:min(1200px,100% - 40px);margin-inline:auto}
.narrow{width:min(820px,100% - 40px)}
h1,h2,h3{letter-spacing:-.025em;font-weight:700}
h2{font-size:clamp(2rem,1.2rem + 2.6vw,3.25rem);line-height:1.04;margin-bottom:.6em}
h3{font-size:1.15rem;letter-spacing:-.01em}
mark{background:none;color:inherit;background-image:linear-gradient(transparent 62%,var(--lime) 62%,var(--lime) 92%,transparent 92%);padding:0 .08em}
.eyebrow{font:600 .78rem/1 var(--ev-font-mono);text-transform:uppercase;letter-spacing:.14em;color:var(--ev-accent);margin-bottom:1.1em}
.muted{color:var(--ev-muted)}
.ico{width:1.1em;height:1.1em;flex:none;display:inline-block}
.btn{display:inline-flex;align-items:center;gap:.55em;background:var(--ev-accent);color:#fff;text-decoration:none;font-weight:650;padding:.85em 1.35em;border-radius:999px;box-shadow:0 1px 0 rgba(255,255,255,.25) inset,0 10px 30px -10px rgba(58,43,224,.7);transition:transform .2s ease,box-shadow .2s ease}
.btn:hover{transform:translateY(-2px);box-shadow:0 1px 0 rgba(255,255,255,.25) inset,0 16px 40px -12px rgba(58,43,224,.85)}
.btn:focus-visible,.btn-ghost:focus-visible,.mobile-cta:focus-visible{outline:3px solid var(--lime);outline-offset:3px}
.btn .ico{transition:transform .2s ease}
.btn:hover .ico{transform:translateX(3px)}
.btn-sm{padding:.6em 1.05em;font-size:.9rem;box-shadow:none}
.btn-lg{padding:1.05em 1.7em;font-size:1.06rem}
.btn-ghost{color:#fff;text-decoration:none;font-weight:600;padding:.85em .4em;border-bottom:1px solid rgba(255,255,255,.35)}
.btn-inv{background:var(--lime);color:var(--ink);box-shadow:0 14px 40px -14px rgba(215,255,61,.7)}

.top{position:sticky;top:0;z-index:20;background:rgba(18,16,22,.78);backdrop-filter:saturate(1.4) blur(14px);-webkit-backdrop-filter:saturate(1.4) blur(14px);border-bottom:1px solid var(--line);color:#fff}
.top-in{display:flex;align-items:center;justify-content:space-between;gap:20px;height:64px}
.brand{display:flex;align-items:center;gap:.5em;font:700 1.08rem var(--ev-font-heading);text-decoration:none;letter-spacing:-.02em}
.brand-mark{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:var(--lime);color:var(--ink);font-size:.95rem}
.brand-ai{font:600 .68rem var(--ev-font-mono);border:1px solid rgba(255,255,255,.35);border-radius:6px;padding:.25em .45em}
.top-nav{display:flex;gap:28px;font-size:.92rem}
.top-nav a{text-decoration:none;color:rgba(255,255,255,.72)}
.top-nav a:hover{color:#fff}

.hero{background:radial-gradient(1200px 600px at 80% -10%,rgba(58,43,224,.55),transparent 60%),radial-gradient(700px 400px at -10% 110%,rgba(215,255,61,.14),transparent 60%),var(--ink);color:#f4f2ff;padding:clamp(56px,9vw,120px) 0 0;position:relative}
.hero::before{content:"";position:absolute;inset:0;background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:56px 56px;mask-image:radial-gradient(circle at 70% 30%,#000,transparent 70%);-webkit-mask-image:radial-gradient(circle at 70% 30%,#000,transparent 70%);opacity:.5;pointer-events:none}
.hero-in{display:grid;grid-template-columns:1.02fr 1fr;gap:clamp(32px,5vw,72px);align-items:center;position:relative}
.pill{display:inline-flex;align-items:center;gap:.6em;font-size:.84rem;color:#e7e4ff;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);border-radius:999px;padding:.5em 1em;margin-bottom:1.6em}
.pill-dot{width:8px;height:8px;border-radius:50%;background:var(--lime);box-shadow:0 0 0 4px rgba(215,255,61,.18);animation:pulse 2s ease-in-out infinite}
@keyframes pulse{50%{box-shadow:0 0 0 8px rgba(215,255,61,0)}}
.hero h1{font-size:clamp(2.6rem,1.2rem + 5vw,5.4rem);line-height:.98;letter-spacing:-.045em;margin-bottom:.45em}
.hero mark,.final mark{background:none;color:var(--lime);padding:0}
.lead{font-size:clamp(1.06rem,1rem + .35vw,1.25rem);color:#c9c5dc;max-width:34em;margin-bottom:2em}
.cta-row{display:flex;flex-wrap:wrap;align-items:center;gap:18px 26px;margin-bottom:2em}
.ticks{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:10px 22px;font-size:.92rem;color:#bdb8d2}
.ticks li{display:flex;align-items:center;gap:.5em}
.ticks .ico{color:var(--lime)}

.hero-vis{position:relative}
.ed{border-radius:16px;background:#1b1922;border:1px solid rgba(255,255,255,.12);box-shadow:0 40px 120px -30px rgba(0,0,0,.8),0 0 0 1px rgba(58,43,224,.25);overflow:hidden;transform:perspective(1600px) rotateY(-7deg) rotateX(3deg);font:13px/1.65 var(--ev-font-mono)}
.ed-bar{display:flex;align-items:center;gap:7px;padding:12px 14px;border-bottom:1px solid var(--line);background:#15131b}
.dot{width:11px;height:11px;border-radius:50%;background:#3a3744}
.dot:nth-child(1){background:#ff5f57}.dot:nth-child(2){background:#febc2e}.dot:nth-child(3){background:#28c840}
.ed-title{margin-left:10px;color:#8e89a3;font-size:12px}
.ed-body{display:grid;grid-template-columns:150px 1fr}
.ed-tree{display:grid;align-content:start;gap:3px;padding:14px 12px;border-right:1px solid var(--line);color:#8e89a3;font-size:12px}
.tr-h{font-size:10px;letter-spacing:.12em;margin-bottom:6px;color:#6c6780}
.tr{padding:2px 8px;border-radius:5px}
.tr.on{background:rgba(58,43,224,.35);color:#fff}
.ed-code{padding:14px 16px 16px;color:#dcd8ee;min-width:0}
.ln{white-space:pre;overflow:hidden;text-overflow:ellipsis}
.ln-n{display:inline-block;width:2.2em;color:#575265}
.k{color:#c792ea}.f{color:#82aaff}.n{color:#f78c6c}
.ai{margin-top:14px;display:grid;gap:8px;font-family:var(--ev-font-inter);font-size:13px}
.ai-q,.ai-a{border-radius:12px;padding:10px 12px;line-height:1.45}
.ai-q{background:#26232f;color:#ebe8f7}
.ai-a{background:rgba(215,255,61,.1);color:#e6ffa1;border:1px solid rgba(215,255,61,.25)}
.ai-who{display:block;font:600 10px var(--ev-font-mono);text-transform:uppercase;letter-spacing:.12em;color:#8e89a3;margin-bottom:3px}
.ai-ok{color:var(--lime);font-weight:700}
.float{position:absolute;background:#fff;color:var(--ink);border-radius:14px;padding:12px 16px;font-size:.88rem;box-shadow:0 20px 50px -16px rgba(0,0,0,.6);animation:bob 6s ease-in-out infinite}
.float strong{font:700 1.5rem/1 var(--ev-font-heading);margin-right:.2em;letter-spacing:-.03em}
.f1{left:-28px;bottom:58px}
.f2{right:-14px;top:-22px;background:var(--lime);animation-delay:-3s}
@keyframes bob{50%{transform:translateY(-8px)}}

.facts{display:grid;grid-template-columns:repeat(4,1fr);margin-top:clamp(56px,8vw,96px);border-top:1px solid var(--line);position:relative}
.fact-c{padding:22px 0;display:grid;gap:4px;border-right:1px solid var(--line);padding-left:22px}
.fact-c:first-child{padding-left:0}
.fact-c:last-child{border-right:0}
.fact-l{font:600 .72rem var(--ev-font-mono);letter-spacing:.14em;text-transform:uppercase;color:#8e89a3}
.fact-v{font:600 1.05rem var(--ev-font-heading);color:#fff}

.band{background:var(--lime);color:var(--ink);padding:clamp(40px,6vw,72px) 0}
.band-q{font:600 clamp(1.4rem,1rem + 1.6vw,2.3rem)/1.18 var(--ev-font-heading);letter-spacing:-.025em;max-width:28em;margin-bottom:.6em}
.band-q em{font-style:normal;text-decoration:underline;text-decoration-thickness:3px;text-underline-offset:5px}
.band-who{font:500 .85rem var(--ev-font-mono);margin:0;color:#2c3500}

.sec{padding:clamp(72px,10vw,140px) 0}
.sec-alt{background:#efece3}
.sec-dark{background:var(--ink);color:#f1effa}
.sec-dark .eyebrow{color:var(--lime)}
.head{max-width:720px;margin-bottom:clamp(36px,5vw,64px)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:clamp(32px,5vw,80px)}
.two-wide{grid-template-columns:.85fr 1.15fr}
.list{list-style:none;padding:0;margin:0;display:grid;gap:22px}
.list li{display:flex;gap:16px;align-items:flex-start}
.list p{color:var(--ev-muted);margin:.25em 0 0}
.list strong{font-size:1.08rem}
.pain-x{display:grid;place-items:center;width:28px;height:28px;flex:none;border-radius:50%;background:#f4dcd6;color:#9b2c16;font-weight:700}
.after{background:var(--ev-surface);border:1px solid var(--ev-border);border-radius:24px;padding:clamp(26px,4vw,44px);box-shadow:0 30px 80px -40px rgba(58,43,224,.35)}
.gain .ico{width:28px;height:28px;padding:5px;border-radius:50%;background:var(--ev-accent);color:#fff}

.projs{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
.proj{background:var(--ev-surface);border:1px solid var(--ev-border);border-radius:22px;padding:28px;display:flex;flex-direction:column;gap:6px;transition:transform .25s ease,box-shadow .25s ease}
.proj:hover{transform:translateY(-4px);box-shadow:0 24px 60px -30px rgba(22,20,15,.35)}
.proj p{color:var(--ev-muted);flex:1}
.proj-tag{align-self:flex-start;font:600 .7rem var(--ev-font-mono);letter-spacing:.12em;text-transform:uppercase;background:#ece9ff;color:#2a1fae;border-radius:999px;padding:.4em .8em;margin-bottom:10px}
.proj-m{font:700 1.05rem var(--ev-font-heading);border-top:1px solid var(--ev-border);padding-top:14px;color:var(--ev-accent)}

.sticky-head{position:sticky;top:100px;align-self:start}
.sticky-head .btn{margin-top:1em}
.steps{list-style:none;padding:0;margin:0;border-left:2px solid var(--ev-border)}
.step{display:grid;grid-template-columns:84px 1fr;gap:18px;padding:0 0 34px 28px;position:relative}
.step::before{content:"";position:absolute;left:-7px;top:6px;width:12px;height:12px;border-radius:50%;background:var(--ev-bg);border:2px solid var(--ev-accent)}
.step-t{font:600 .95rem var(--ev-font-mono);color:var(--ev-accent);padding-top:2px}
.step h3{margin-bottom:.3em}
.step p{color:var(--ev-muted);margin:0}

.gets{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:var(--line);border:1px solid var(--line);border-radius:22px;overflow:hidden}
.get{background:var(--ink);padding:32px 26px}
.get-n{font:600 .8rem var(--ev-font-mono);color:var(--lime);display:block;margin-bottom:40px}
.get p{color:#aaa5bf;margin:0}

.trainer{display:grid;grid-template-columns:220px 1fr;gap:clamp(28px,5vw,64px);align-items:center;max-width:1000px}
.avatar{aspect-ratio:1;border-radius:28px;display:grid;place-items:center;font:700 4rem var(--ev-font-heading);color:#fff;background:linear-gradient(140deg,#3a2be0,#121016 75%);box-shadow:0 30px 70px -30px rgba(58,43,224,.7)}
.lead-d{font-size:1.12rem;color:var(--ev-muted);max-width:38em}
.stats{display:flex;flex-wrap:wrap;gap:16px 44px;margin-top:1.4em}
.stats strong{display:block;font:700 2rem/1 var(--ev-font-heading);letter-spacing:-.03em}
.stats span{font-size:.88rem;color:var(--ev-muted)}

.sec-reg{background:linear-gradient(180deg,#efece3,#f6f4ee)}
.reg{display:grid;grid-template-columns:.9fr 1.1fr;gap:clamp(32px,5vw,72px);align-items:start}
.cd{margin:1.6em 0 2em}
.cd .ev-cd-part{background:var(--ev-surface);border:1px solid var(--ev-border);border-radius:14px;padding:12px 10px;min-width:74px}
.cd .ev-cd-num{font-size:clamp(1.8rem,3vw,2.4rem)}
.ticks-d{display:grid;color:var(--ev-text);font-size:.98rem;gap:12px}
.ticks-d .ico{color:var(--ev-accent)}
.guarantee{margin-top:2em;border:1.5px dashed var(--ev-accent);border-radius:18px;padding:18px 20px;background:rgba(58,43,224,.05)}
.guarantee p{margin:.3em 0 0;color:var(--ev-muted)}
.reg-card{background:var(--ev-surface);border-radius:28px;padding:clamp(24px,4vw,44px);box-shadow:0 50px 120px -50px rgba(22,20,15,.45),0 0 0 1px var(--ev-border);scroll-margin-top:90px}
.reg-card .ev-form{max-width:none}
.reg-card .ev-form-title{font-size:1.6rem;letter-spacing:-.02em}
.ev-ticket{background:#faf9f5;border-radius:14px;padding:16px 18px}
.ev-ticket:has(input:checked){background:#f3f1ff}
.ev-ticket-price{font-family:var(--ev-font-heading);font-size:1.1rem}
.ev-input{border-radius:12px;padding:13px 15px;border-color:#d9d4c6}
.ev-input:focus{outline:3px solid rgba(58,43,224,.25);border-color:var(--ev-accent)}
.ev-button{border-radius:999px;padding:17px 26px;font-size:1.05rem;box-shadow:0 14px 34px -12px rgba(58,43,224,.75)}

.faq{border-bottom:1px solid var(--ev-border)}
.faq summary{list-style:none;cursor:pointer;display:flex;justify-content:space-between;gap:24px;padding:24px 0;font:600 1.18rem var(--ev-font-heading);letter-spacing:-.015em}
.faq summary::-webkit-details-marker{display:none}
.faq-i{font:400 1.6rem/1 var(--ev-font-inter);color:var(--ev-accent);transition:transform .2s ease}
.faq[open] .faq-i{transform:rotate(45deg)}
.faq p{color:var(--ev-muted);margin:-6px 0 24px;max-width:44em}

.final{background:radial-gradient(900px 400px at 50% 120%,rgba(58,43,224,.6),transparent 70%),var(--ink);color:#fff;text-align:center;padding:clamp(80px,11vw,150px) 0}
.final-in{display:grid;justify-items:center;gap:30px}
.final h2{font-size:clamp(2.2rem,1.2rem + 3.6vw,4.4rem);max-width:15em;margin:0}
.final-s{color:#aaa5bf;margin:0;font-size:.95rem}
.foot{background:var(--ink);color:#8e89a3;border-top:1px solid var(--line);font-size:.88rem}
.foot-in{display:flex;justify-content:space-between;padding:26px 0}
.mobile-cta{display:none}

@media (max-width:980px){
  .hero-in,.two,.two-wide,.reg{grid-template-columns:1fr}
  .ed{transform:none}
  .projs,.gets{grid-template-columns:1fr 1fr}
  .sticky-head{position:static}
  .f1{left:8px}.f2{right:8px}
}
@media (max-width:720px){
  .ev-page{font-size:16px}
  .top-nav{display:none}
  .facts{grid-template-columns:1fr 1fr}
  .fact-c{padding-left:0;border-right:0;border-bottom:1px solid var(--line)}
  .projs,.gets{grid-template-columns:1fr}
  .ed-body{grid-template-columns:1fr}
  .ed-tree{display:none}
  .float{display:none}
  .trainer{grid-template-columns:1fr}
  .avatar{width:120px;font-size:2.4rem;border-radius:22px}
  .step{grid-template-columns:1fr;gap:4px}
  .pill{font-size:.78rem}
  .pill .ev-fact,.pill-sep{display:none}
  .cd{flex-wrap:nowrap;gap:8px}
  .cd .ev-cd-part{min-width:0;flex:1;padding:10px 4px}
  .cd .ev-cd-label{font-size:.64rem;letter-spacing:.04em}
  .ev-ticket{display:grid;grid-template-columns:auto 1fr;column-gap:12px}
  .ev-ticket-price{grid-column:2;margin-top:6px}
  .reg-card{border-radius:22px}
  .mobile-cta{display:flex;align-items:center;justify-content:center;gap:.5em;position:fixed;left:14px;right:14px;bottom:14px;z-index:30;background:var(--ev-accent);color:#fff;text-decoration:none;font-weight:700;padding:16px;border-radius:999px;box-shadow:0 18px 40px -12px rgba(58,43,224,.8)}
  .foot-in{padding-bottom:96px}
}
@supports (animation-timeline:scroll()){
  @media (max-width:720px){.mobile-cta{animation:cta-in linear both;animation-timeline:scroll(root);animation-range:0 900px}}
  @keyframes cta-in{0%,80%{opacity:0;transform:translateY(140%)}100%{opacity:1;transform:none}}
}
@media (prefers-reduced-motion:reduce){.pill-dot,.float{animation:none}.ed{transform:none}}
`

export const cursorWorkshop: PageDoc = {
  v: 1,
  css,
  body,
  form: {
    title: 'Ihr Platz im Workshop',
    submit: 'Jetzt Platz sichern',
    success: 'Ihr Platz ist reserviert.',
    questions: [
      { id: 'company', label: 'Unternehmen', type: 'text', required: true },
      { id: 'role', label: 'Ihre Rolle', type: 'select', options: ['Geschäftsführung', 'IT-Leitung', 'Fachabteilung', 'Andere'], required: true },
      { id: 'process', label: 'Welchen Prozess würden Sie gern als Werkzeug haben?', type: 'longtext', help: 'Optional. Wir bereiten passende Beispiele vor.' },
    ],
  },
}
