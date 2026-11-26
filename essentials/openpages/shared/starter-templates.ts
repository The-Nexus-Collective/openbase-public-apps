export const STARTER_CATEGORIES = ['meetings', 'projects', 'team', 'personal'] as const
export type StarterCategory = (typeof STARTER_CATEGORIES)[number]
export const STARTER_LANGUAGES = ['en', 'de', 'nb', 'pl'] as const
export type StarterLanguage = (typeof STARTER_LANGUAGES)[number]
type Said = Record<StarterLanguage, string>
export type Starter = { id: string; category: StarterCategory; icon: string; title: Said; description: Said; body: Said; welcome?: boolean }

export const STARTERS: Starter[] = [
  {
    id: 'meeting-notes',
    category: 'meetings',
    icon: '🗓️',
    welcome: true,
    title: { en: 'Meeting notes @today', de: 'Besprechungsnotizen @today', nb: 'Møtenotater @today', pl: 'Notatki ze spotkania @today' },
    description: { en: 'Agenda, notes, decisions and next steps', de: 'Tagesordnung, Notizen, Entscheidungen und nächste Schritte', nb: 'Agenda, notater, beslutninger og neste steg', pl: 'Agenda, notatki, decyzje i kolejne kroki' },
    body: {
      en: '**Date:** @today\n**Written by:** @me\n\n## Agenda\n\n- \n\n## Notes\n\n- \n\n## Decisions\n\n- \n\n## Next steps\n\n- [ ] ',
      de: '**Datum:** @today\n**Geschrieben von:** @me\n\n## Tagesordnung\n\n- \n\n## Notizen\n\n- \n\n## Entscheidungen\n\n- \n\n## Nächste Schritte\n\n- [ ] ',
      nb: '**Dato:** @today\n**Skrevet av:** @me\n\n## Agenda\n\n- \n\n## Notater\n\n- \n\n## Beslutninger\n\n- \n\n## Neste steg\n\n- [ ] ',
      pl: '**Data:** @today\n**Autor:** @me\n\n## Agenda\n\n- \n\n## Notatki\n\n- \n\n## Decyzje\n\n- \n\n## Kolejne kroki\n\n- [ ] ',
    },
  },
  {
    id: 'one-on-one',
    category: 'meetings',
    icon: '🤝',
    title: { en: '1:1 @today', de: '1:1 @today', nb: '1:1 @today', pl: '1:1 @today' },
    description: { en: 'Topics from both sides, feedback and follow-ups', de: 'Themen beider Seiten, Feedback und Folgeaufgaben', nb: 'Temaer fra begge sider, tilbakemeldinger og oppfølging', pl: 'Tematy obu stron, informacja zwrotna i dalsze działania' },
    body: {
      en: '## How are things going?\n\n\n\n## Topics\n\n- \n\n## Feedback\n\n- \n\n## Follow-ups\n\n- [ ] ',
      de: '## Wie läuft es?\n\n\n\n## Themen\n\n- \n\n## Feedback\n\n- \n\n## Folgeaufgaben\n\n- [ ] ',
      nb: '## Hvordan går det?\n\n\n\n## Temaer\n\n- \n\n## Tilbakemeldinger\n\n- \n\n## Oppfølging\n\n- [ ] ',
      pl: '## Jak idzie?\n\n\n\n## Tematy\n\n- \n\n## Informacja zwrotna\n\n- \n\n## Dalsze działania\n\n- [ ] ',
    },
  },
  {
    id: 'project-brief',
    category: 'projects',
    icon: '🚀',
    welcome: true,
    title: { en: 'Project brief', de: 'Projektsteckbrief', nb: 'Prosjektbeskrivelse', pl: 'Karta projektu' },
    description: { en: 'Goal, scope, people, milestones and risks on one page', de: 'Ziel, Umfang, Beteiligte, Meilensteine und Risiken auf einer Seite', nb: 'Mål, omfang, personer, milepæler og risikoer på én side', pl: 'Cel, zakres, osoby, kamienie milowe i ryzyka na jednej stronie' },
    body: {
      en: '**Owner:** @me\n**Started:** @today\n\n## Goal\n\nWhat changes when this project is done?\n\n## Scope\n\n- In: \n- Out: \n\n## People\n\n- \n\n## Milestones\n\n| Milestone | Date | Status |\n| --- | --- | --- |\n|  |  |  |\n\n## Risks\n\n- ',
      de: '**Verantwortlich:** @me\n**Begonnen:** @today\n\n## Ziel\n\nWas ändert sich, wenn dieses Projekt fertig ist?\n\n## Umfang\n\n- Dazu gehört: \n- Nicht dazu: \n\n## Beteiligte\n\n- \n\n## Meilensteine\n\n| Meilenstein | Datum | Stand |\n| --- | --- | --- |\n|  |  |  |\n\n## Risiken\n\n- ',
      nb: '**Ansvarlig:** @me\n**Startet:** @today\n\n## Mål\n\nHva endres når prosjektet er ferdig?\n\n## Omfang\n\n- Med: \n- Ikke med: \n\n## Personer\n\n- \n\n## Milepæler\n\n| Milepæl | Dato | Status |\n| --- | --- | --- |\n|  |  |  |\n\n## Risikoer\n\n- ',
      pl: '**Właściciel:** @me\n**Rozpoczęty:** @today\n\n## Cel\n\nCo się zmieni, gdy projekt zostanie ukończony?\n\n## Zakres\n\n- W zakresie: \n- Poza zakresem: \n\n## Osoby\n\n- \n\n## Kamienie milowe\n\n| Kamień milowy | Data | Status |\n| --- | --- | --- |\n|  |  |  |\n\n## Ryzyka\n\n- ',
    },
  },
  {
    id: 'team-home',
    category: 'team',
    icon: '🏠',
    welcome: true,
    title: { en: 'Team home', de: 'Team-Startseite', nb: 'Teamets hjemmeside', pl: 'Strona główna zespołu' },
    description: { en: 'Who we are, how we work and where things live', de: 'Wer wir sind, wie wir arbeiten und wo alles liegt', nb: 'Hvem vi er, hvordan vi jobber og hvor ting ligger', pl: 'Kim jesteśmy, jak pracujemy i gdzie co jest' },
    body: {
      en: '## Who we are\n\n\n\n## How we work\n\n- Meetings: \n- Where we talk: \n- How we decide: \n\n## Where things live\n\n- \n\n## New here?\n\n- [ ] Read this page\n- [ ] Say hello to the team',
      de: '## Wer wir sind\n\n\n\n## Wie wir arbeiten\n\n- Besprechungen: \n- Wo wir uns austauschen: \n- Wie wir entscheiden: \n\n## Wo alles liegt\n\n- \n\n## Neu hier?\n\n- [ ] Diese Seite lesen\n- [ ] Das Team begrüßen',
      nb: '## Hvem vi er\n\n\n\n## Hvordan vi jobber\n\n- Møter: \n- Hvor vi snakker sammen: \n- Hvordan vi bestemmer: \n\n## Hvor ting ligger\n\n- \n\n## Ny her?\n\n- [ ] Les denne siden\n- [ ] Si hei til teamet',
      pl: '## Kim jesteśmy\n\n\n\n## Jak pracujemy\n\n- Spotkania: \n- Gdzie rozmawiamy: \n- Jak podejmujemy decyzje: \n\n## Gdzie co jest\n\n- \n\n## Nowa osoba?\n\n- [ ] Przeczytaj tę stronę\n- [ ] Przywitaj się z zespołem',
    },
  },
  {
    id: 'retrospective',
    category: 'team',
    icon: '🔁',
    title: { en: 'Retrospective @today', de: 'Retrospektive @today', nb: 'Retrospektiv @today', pl: 'Retrospektywa @today' },
    description: { en: 'What went well, what did not and what to try next', de: 'Was gut lief, was nicht und was wir als Nächstes versuchen', nb: 'Hva gikk bra, hva gikk ikke og hva vi prøver neste gang', pl: 'Co poszło dobrze, co nie i co spróbujemy następnym razem' },
    body: {
      en: '## What went well\n\n- \n\n## What did not\n\n- \n\n## What we try next\n\n- [ ] ',
      de: '## Was gut lief\n\n- \n\n## Was nicht gut lief\n\n- \n\n## Was wir als Nächstes versuchen\n\n- [ ] ',
      nb: '## Hva gikk bra\n\n- \n\n## Hva gikk ikke\n\n- \n\n## Hva vi prøver neste gang\n\n- [ ] ',
      pl: '## Co poszło dobrze\n\n- \n\n## Co nie wyszło\n\n- \n\n## Co spróbujemy następnym razem\n\n- [ ] ',
    },
  },
  {
    id: 'weekly-plan',
    category: 'personal',
    icon: '✅',
    title: { en: 'My week', de: 'Meine Woche', nb: 'Uken min', pl: 'Mój tydzień' },
    description: { en: 'Priorities, a list per day and notes for later', de: 'Prioritäten, eine Liste pro Tag und Notizen für später', nb: 'Prioriteringer, en liste per dag og notater til senere', pl: 'Priorytety, lista na każdy dzień i notatki na później' },
    body: {
      en: '**Week of** @today\n\n## Priorities\n\n1. \n2. \n3. \n\n## Monday\n\n- [ ] \n\n## Tuesday\n\n- [ ] \n\n## Wednesday\n\n- [ ] \n\n## Thursday\n\n- [ ] \n\n## Friday\n\n- [ ] \n\n## Notes\n\n',
      de: '**Woche vom** @today\n\n## Prioritäten\n\n1. \n2. \n3. \n\n## Montag\n\n- [ ] \n\n## Dienstag\n\n- [ ] \n\n## Mittwoch\n\n- [ ] \n\n## Donnerstag\n\n- [ ] \n\n## Freitag\n\n- [ ] \n\n## Notizen\n\n',
      nb: '**Uken fra** @today\n\n## Prioriteringer\n\n1. \n2. \n3. \n\n## Mandag\n\n- [ ] \n\n## Tirsdag\n\n- [ ] \n\n## Onsdag\n\n- [ ] \n\n## Torsdag\n\n- [ ] \n\n## Fredag\n\n- [ ] \n\n## Notater\n\n',
      pl: '**Tydzień od** @today\n\n## Priorytety\n\n1. \n2. \n3. \n\n## Poniedziałek\n\n- [ ] \n\n## Wtorek\n\n- [ ] \n\n## Środa\n\n- [ ] \n\n## Czwartek\n\n- [ ] \n\n## Piątek\n\n- [ ] \n\n## Notatki\n\n',
    },
  },
]

export function starterLanguage(locale: string | null | undefined): StarterLanguage {
  const lang = (locale ?? 'en').toLowerCase().split(/[-_]/)[0] ?? 'en'
  const mapped = lang === 'no' || lang === 'nn' ? 'nb' : lang
  return STARTER_LANGUAGES.find((l) => l === mapped) ?? 'en'
}

export const starterById = (id: string) => STARTERS.find((s) => s.id === id) ?? null
