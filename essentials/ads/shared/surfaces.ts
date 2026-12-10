// Titles of the views this app adds to other apps, in every platform language (`LOCALES` in apps/workspace-portal/src/i18n/config.ts),
// English first. The manifest reads them, and it cannot read src/i18n.ts, which needs the shell.
export const SURFACE_TITLES = {
  nav: { en: 'Ads', de: 'Ads', pl: 'Ads', nb: 'Ads' },
  account: { en: 'Paid ABM & Conversions', de: 'Bezahltes ABM & Conversions', pl: 'Płatne ABM i konwersje', nb: 'Betalt ABM og konverteringer' },
} as const
