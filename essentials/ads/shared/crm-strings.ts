export type AdsLocale = 'en' | 'de' | 'pl' | 'nb'

export type AdsHintCode = 'install_opencrm' | 'install_pipeline' | 'grant_crm_access'

export type LocalizedHint = Record<AdsLocale, string>

export const ADS_HINT_MESSAGES: Record<AdsHintCode, LocalizedHint> = {
  install_opencrm: {
    en: 'Install OpenCRM to link paid ad clicks and won deals (deal@2) with organizations and people.',
    de: 'Installiere OpenCRM, um Anzeigenklicks und gewonnene Deals (deal@2) mit Organisationen und Personen zu verknüpfen.',
    pl: 'Zainstaluj OpenCRM, aby połączyć kliknięcia reklam i wygrane szanse (deal@2) z organizacjami i osobami.',
    nb: 'Installer OpenCRM for å koble annonseklikk og vunne avtaler (deal@2) med organisasjoner og personer.',
  },
  install_pipeline: {
    en: 'Install Pipeline to build target audiences from target-account@1 and lead@2 and capture ad clicks as leads.',
    de: 'Installiere Pipeline, um Zielgruppen aus target-account@1 und lead@2 aufzubauen und Anzeigenklicks als Leads zu erfassen.',
    pl: 'Zainstaluj Pipeline, aby budować grupy docelowe z target-account@1 i lead@2 oraz zapisywać kliknięcia reklam jako leady.',
    nb: 'Installer Pipeline for å bygge målgrupper fra target-account@1 og lead@2 og registrere annonseklikk som leads.',
  },
  grant_crm_access: {
    en: 'OpenCRM is installed. Grant Ads reader access in OpenCRM settings so won deals reach your ad networks automatically.',
    de: 'OpenCRM ist installiert. Gib Ads in den OpenCRM-Einstellungen Leserechte, damit gewonnene Deals automatisch an deine Werbenetzwerke gehen.',
    pl: 'OpenCRM jest zainstalowane. Nadaj aplikacji Ads uprawnienia odczytu w ustawieniach OpenCRM, aby wygrane szanse trafiały automatycznie do sieci reklamowych.',
    nb: 'OpenCRM er installert. Gi Ads lesetilgang i OpenCRM-innstillingene slik at vunne avtaler sendes automatisk til annonsenettverkene.',
  },
}
