export type OutreachLocale = 'en' | 'de' | 'pl' | 'nb'

export type HolderHintCode =
  | 'ready'
  | 'install_opencrm_and_pipeline'
  | 'install_opencrm'
  | 'install_pipeline'

export type LocalizedHolderText = Record<OutreachLocale, string>

export const HOLDER_HINT_MESSAGES: Record<HolderHintCode, LocalizedHolderText> = {
  ready: {
    en: 'OpenCRM and Pipeline are installed and ready.',
    de: 'OpenCRM und Pipeline sind installiert und bereit.',
    pl: 'OpenCRM i Pipeline są zainstalowane i gotowe.',
    nb: 'OpenCRM og Pipeline er installert og klare.',
  },
  install_opencrm_and_pipeline: {
    en: 'OpenCRM and Pipeline are required for Outreach. Install both from the App Store (OpenGTM bundle) and grant Outreach access.',
    de: 'OpenCRM und Pipeline werden für Outreach benötigt. Installiere beide aus dem App Store (OpenGTM-Paket) und gib Outreach Zugriff.',
    pl: 'OpenCRM i Pipeline są wymagane przez Outreach. Zainstaluj obie aplikacje z App Store (pakiet OpenGTM) i nadaj Outreach dostęp.',
    nb: 'OpenCRM og Pipeline kreves for Outreach. Installer begge fra App Store (OpenGTM-pakken) og gi Outreach tilgang.',
  },
  install_opencrm: {
    en: 'OpenCRM is required for Outreach (people, organizations and deals). Install OpenCRM from the App Store (OpenGTM bundle) and grant Outreach access.',
    de: 'OpenCRM wird für Outreach benötigt (Personen, Organisationen und Deals). Installiere OpenCRM aus dem App Store (OpenGTM-Paket) und gib Outreach Zugriff.',
    pl: 'OpenCRM jest wymagane przez Outreach (osoby, organizacje i szanse sprzedaży). Zainstaluj OpenCRM z App Store (pakiet OpenGTM) i nadaj Outreach dostęp.',
    nb: 'OpenCRM kreves for Outreach (personer, organisasjoner og avtaler). Installer OpenCRM fra App Store (OpenGTM-pakken) og gi Outreach tilgang.',
  },
  install_pipeline: {
    en: 'Pipeline is required for Outreach (leads, suppression list and approvals). Install Pipeline from the App Store (OpenGTM bundle) and grant Outreach access.',
    de: 'Pipeline wird für Outreach benötigt (Leads, Sperrliste und Freigaben). Installiere Pipeline aus dem App Store (OpenGTM-Paket) und gib Outreach Zugriff.',
    pl: 'Pipeline jest wymagane przez Outreach (leady, lista blokad i akceptacje). Zainstaluj Pipeline z App Store (pakiet OpenGTM) i nadaj Outreach dostęp.',
    nb: 'Pipeline kreves for Outreach (leads, sperreliste og godkjenninger). Installer Pipeline fra App Store (OpenGTM-pakken) og gi Outreach tilgang.',
  },
}
