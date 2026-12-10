// Titles of the surfaces this app adds to other apps, in every platform language (`LOCALES` in apps/web/src/i18n/config.ts).
// The manifest reads them without importing the browser UI bundle.
export const SURFACE_TITLES = {
  meeting: {
    en: 'Notes',
    de: 'Notizen',
    pl: 'Notatki',
    nb: 'Notater',
  },
} as const
