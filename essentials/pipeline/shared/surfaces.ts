// Titles of the views this app adds to other apps, in every platform language (`LOCALES` in apps/workspace-portal/src/i18n/config.ts),
// English first. The manifest reads them, and it cannot read src/i18n.ts, which needs the shell.
export const SURFACE_TITLES = {
  nav: { en: 'Pipeline', de: 'Pipeline', pl: 'Pipeline', nb: 'Pipeline' },
  deal: { en: 'Deal Room & Calls', de: 'Deal Room & Calls', pl: 'Deal Room i rozmowy', nb: 'Deal Room og samtaler' },
} as const
