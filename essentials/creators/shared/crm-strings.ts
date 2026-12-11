export type CreatorsLocale = 'en' | 'de' | 'pl' | 'nb'

export type CreatorsHintCode = 'install_opencrm' | 'install_pipeline' | 'grant_crm_access'

export type LocalizedHint = Record<CreatorsLocale, string>

export const CREATORS_HINT_MESSAGES: Record<CreatorsHintCode, LocalizedHint> = {
  install_opencrm: {
    en: 'Install OpenCRM to invite customer champions from won deals (deal@2) and propagate person erasures (person@1).',
    de: 'Installiere OpenCRM, um Kunden-Champions aus gewonnenen Deals (deal@2) einzuladen und Löschungen von Personen (person@1) weiterzugeben.',
    pl: 'Zainstaluj OpenCRM, aby zapraszać ambasadorów z wygranych szans (deal@2) i przekazywać usunięcia osób (person@1).',
    nb: 'Installer OpenCRM for å invitere kundereferanser fra vunne avtaler (deal@2) og videreføre sletting av personer (person@1).',
  },
  install_pipeline: {
    en: 'Install Pipeline to attribute creator referrals into lead@2, signal target-account@1 and resolve market context.',
    de: 'Installiere Pipeline, um Creator-Empfehlungen in lead@2 zu erfassen, target-account@1 zu signalisieren und den Markt zuzuordnen.',
    pl: 'Zainstaluj Pipeline, aby przypisywać polecenia twórców do lead@2, wysyłać sygnały do target-account@1 i pobierać rynek.',
    nb: 'Installer Pipeline for å tilskrive henvisninger til lead@2, sende signaler til target-account@1 og hente marked.',
  },
  grant_crm_access: {
    en: 'OpenCRM is installed. Grant Creators reader access in OpenCRM settings so won deals and person erasures sync automatically.',
    de: 'OpenCRM ist installiert. Gib Creators in den OpenCRM-Einstellungen Leserechte, damit gewonnene Deals und Löschungen automatisch synchronisiert werden.',
    pl: 'OpenCRM jest zainstalowane. Nadaj aplikacji Creators uprawnienia odczytu w ustawieniach OpenCRM, aby wygrane szanse i usunięcia synchronizowały się automatycznie.',
    nb: 'OpenCRM er installert. Gi Creators lesetilgang i OpenCRM-innstillingene slik at vunne avtaler og slettinger synkroniseres automatisk.',
  },
}
