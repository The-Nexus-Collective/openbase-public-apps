const en = {
  siteIcon: 'Site icon',
  siteIconHint: 'The small picture browsers show in the tab of every published page: a PNG, ICO, GIF, JPEG or WebP picture of up to 1 MB.',
  searchSite: 'Search this site',
  searchSiteNone: 'No published page matches',
  exportWorkspace: 'Export the whole workspace',
  exportWorkspaceHint: 'Every page you may read, in every space, with databases as CSV and the pictures and files the pages show. Spaces that may not be exported are left out. It runs in the background, up to 5,000 pages.',
  exportWorkspaceStart: 'Start the export',
  exportWorkspaceRunning: 'Exporting… {done} of {total} pages',
  exportWorkspaceDone: '{total} pages exported on {date}',
  exportWorkspaceCut: 'There were more pages than one export holds; the first 5,000 were exported.',
  exportWorkspaceFailed: 'The export stopped: {error}',
  exportWorkspaceSave: 'Save',
  exportWorkspaceTitle: 'Save the workspace export',
  exportWorkspaceAgain: 'Export again',
}

export type SiteWords = typeof en

const de: SiteWords = {
  siteIcon: 'Website-Symbol',
  siteIconHint: 'Das kleine Bild, das Browser im Tab jeder veröffentlichten Seite zeigen: ein PNG-, ICO-, GIF-, JPEG- oder WebP-Bild bis 1 MB.',
  searchSite: 'Diese Website durchsuchen',
  searchSiteNone: 'Keine veröffentlichte Seite passt',
  exportWorkspace: 'Gesamten Arbeitsbereich exportieren',
  exportWorkspaceHint: 'Jede Seite, die du lesen darfst, in jedem Bereich, mit Datenbanken als CSV und den Bildern und Dateien, die die Seiten zeigen. Bereiche, die nicht exportiert werden dürfen, bleiben draußen. Der Export läuft im Hintergrund, bis zu 5.000 Seiten.',
  exportWorkspaceStart: 'Export starten',
  exportWorkspaceRunning: 'Wird exportiert… {done} von {total} Seiten',
  exportWorkspaceDone: '{total} Seiten am {date} exportiert',
  exportWorkspaceCut: 'Es gab mehr Seiten, als ein Export fasst; die ersten 5.000 wurden exportiert.',
  exportWorkspaceFailed: 'Der Export wurde abgebrochen: {error}',
  exportWorkspaceSave: 'Speichern',
  exportWorkspaceTitle: 'Export des Arbeitsbereichs speichern',
  exportWorkspaceAgain: 'Erneut exportieren',
}

const nb: SiteWords = {
  siteIcon: 'Nettstedsikon',
  siteIconHint: 'Det lille bildet nettlesere viser i fanen på hver publiserte side: et PNG-, ICO-, GIF-, JPEG- eller WebP-bilde på opptil 1 MB.',
  searchSite: 'Søk på dette nettstedet',
  searchSiteNone: 'Ingen publisert side passer',
  exportWorkspace: 'Eksporter hele arbeidsområdet',
  exportWorkspaceHint: 'Alle sider du kan lese, i alle områder, med databaser som CSV og bildene og filene sidene viser. Områder som ikke kan eksporteres, utelates. Eksporten går i bakgrunnen, opptil 5 000 sider.',
  exportWorkspaceStart: 'Start eksporten',
  exportWorkspaceRunning: 'Eksporterer … {done} av {total} sider',
  exportWorkspaceDone: '{total} sider eksportert {date}',
  exportWorkspaceCut: 'Det var flere sider enn én eksport rommer; de første 5 000 ble eksportert.',
  exportWorkspaceFailed: 'Eksporten stoppet: {error}',
  exportWorkspaceSave: 'Lagre',
  exportWorkspaceTitle: 'Lagre eksporten av arbeidsområdet',
  exportWorkspaceAgain: 'Eksporter på nytt',
}

const pl: SiteWords = {
  siteIcon: 'Ikona witryny',
  siteIconHint: 'Mały obrazek, który przeglądarki pokazują na karcie każdej opublikowanej strony: obraz PNG, ICO, GIF, JPEG lub WebP do 1 MB.',
  searchSite: 'Szukaj w tej witrynie',
  searchSiteNone: 'Żadna opublikowana strona nie pasuje',
  exportWorkspace: 'Eksportuj cały obszar roboczy',
  exportWorkspaceHint: 'Każda strona, którą możesz czytać, we wszystkich przestrzeniach, z bazami danych jako CSV oraz obrazami i plikami pokazywanymi na stronach. Przestrzenie, których nie wolno eksportować, są pomijane. Eksport działa w tle, do 5000 stron.',
  exportWorkspaceStart: 'Rozpocznij eksport',
  exportWorkspaceRunning: 'Eksportowanie… {done} z {total} stron',
  exportWorkspaceDone: 'Wyeksportowano {total} stron, {date}',
  exportWorkspaceCut: 'Stron było więcej, niż mieści jeden eksport; wyeksportowano pierwsze 5000.',
  exportWorkspaceFailed: 'Eksport został przerwany: {error}',
  exportWorkspaceSave: 'Zapisz',
  exportWorkspaceTitle: 'Zapisz eksport obszaru roboczego',
  exportWorkspaceAgain: 'Eksportuj ponownie',
}

export const siteWords = { en, de, nb, pl }
