// Titles of the views this app adds to other apps, in every platform language (`LOCALES` in apps/workspace-portal/src/i18n/config.ts),
// English first. The manifest reads them, and it cannot read src/i18n.ts, which needs the shell.
export const SURFACE_TITLES = {
  panel: { en: 'Tasks', de: 'Aufgaben', pl: 'Zadania', nb: 'Oppgaver' },
} as const
