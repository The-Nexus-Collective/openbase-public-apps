export type BridgeLocale = 'en' | 'de' | 'pl' | 'nb'

export type CrmHintCode =
  | 'install_opencrm'
  | 'grant_access'
  | 'ready_to_move'
  | 'in_progress'
  | 'needs_attention'
  | 'complete'

export type LocalizedText = Record<BridgeLocale, string>

export const CRM_HINT_MESSAGES: Record<CrmHintCode, LocalizedText> = {
  install_opencrm: {
    en: 'Install OpenCRM to keep organizations, people, roles, deals and the shared activity timeline in one place.',
    de: 'Installiere OpenCRM, um Organisationen, Personen, Rollen, Deals und die gemeinsame Aktivitäts-Timeline an einem Ort zu führen.',
    pl: 'Zainstaluj OpenCRM, aby prowadzić organizacje, osoby, role, szanse sprzedaży i wspólną oś aktywności w jednym miejscu.',
    nb: 'Installer OpenCRM for å samle organisasjoner, personer, roller, avtaler og den felles aktivitetstidslinjen på ett sted.',
  },
  grant_access: {
    en: 'OpenCRM is installed. Grant Pipeline caller and reader access in OpenCRM settings before moving records.',
    de: 'OpenCRM ist installiert. Gib Pipeline in den OpenCRM-Einstellungen Lese- und Aufrufrechte, bevor Daten übertragen werden.',
    pl: 'OpenCRM jest zainstalowane. Nadaj aplikacji Pipeline uprawnienia odczytu i wywoływania w ustawieniach OpenCRM przed przeniesieniem danych.',
    nb: 'OpenCRM er installert. Gi Pipeline lese- og kalltilgang i OpenCRM-innstillingene før data flyttes.',
  },
  ready_to_move: {
    en: 'OpenCRM is ready. Run a dry run first, then move existing accounts, leads and deals into OpenCRM.',
    de: 'OpenCRM ist bereit. Führe zuerst einen Probelauf aus und übertrage dann bestehende Accounts, Leads und Deals nach OpenCRM.',
    pl: 'OpenCRM jest gotowe. Najpierw uruchom próbę bez zapisu, a następnie przenieś istniejące konta, leady i szanse do OpenCRM.',
    nb: 'OpenCRM er klar. Kjør en tørrkjøring først, og flytt deretter eksisterende kontoer, leads og avtaler til OpenCRM.',
  },
  in_progress: {
    en: 'Moving Pipeline records into OpenCRM is in progress. Run another batch or let the daily retry finish the rest.',
    de: 'Die Übertragung der Pipeline-Daten nach OpenCRM läuft. Starte den nächsten Schub oder lass die tägliche Wiederholung den Rest erledigen.',
    pl: 'Przenoszenie danych z Pipeline do OpenCRM jest w toku. Uruchom kolejną partię lub pozwól dziennej próbie dokończyć resztę.',
    nb: 'Flytting av Pipeline-data til OpenCRM pågår. Kjør neste pulje eller la den daglige kjøringen fullføre resten.',
  },
  needs_attention: {
    en: 'Some Pipeline records could not be moved into OpenCRM because of conflicts or errors. Review them and retry.',
    de: 'Einige Pipeline-Einträge konnten wegen Konflikten oder Fehlern nicht nach OpenCRM übertragen werden. Prüfe sie und wiederhole den Lauf.',
    pl: 'Niektórych rekordów z Pipeline nie udało się przenieść do OpenCRM z powodu konfliktów lub błędów. Sprawdź je i spróbuj ponownie.',
    nb: 'Noen Pipeline-oppføringer kunne ikke flyttes til OpenCRM på grunn av konflikter eller feil. Gå gjennom dem og prøv igjen.',
  },
  complete: {
    en: 'All Pipeline accounts, leads and deals are linked with OpenCRM.',
    de: 'Alle Pipeline-Accounts, Leads und Deals sind mit OpenCRM verknüpft.',
    pl: 'Wszystkie konta, leady i szanse z Pipeline są połączone z OpenCRM.',
    nb: 'Alle kontoer, leads og avtaler i Pipeline er koblet til OpenCRM.',
  },
}

export const BRIDGE_SERVER_MESSAGES = {
  crmRequiredForMove: {
    en: 'OpenCRM must be installed in this workspace before moving Pipeline records.',
    de: 'OpenCRM muss in diesem Workspace installiert sein, bevor Pipeline-Daten übertragen werden können.',
    pl: 'OpenCRM musi być zainstalowane w tej przestrzeni przed przeniesieniem danych z Pipeline.',
    nb: 'OpenCRM må være installert i dette arbeidsområdet før Pipeline-data kan flyttes.',
  },
  crmRequiredForLeadV2: {
    en: 'OpenCRM must be installed to create lead@2 records.',
    de: 'OpenCRM muss installiert sein, um lead@2-Einträge anzulegen.',
    pl: 'OpenCRM musi być zainstalowane, aby tworzyć rekordy lead@2.',
    nb: 'OpenCRM må være installert for å opprette lead@2-oppføringer.',
  },
  crmAccessRequired: {
    en: 'Grant Pipeline caller access in OpenCRM before running this action.',
    de: 'Gib Pipeline zuerst Aufrufrechte in OpenCRM, bevor diese Aktion ausgeführt wird.',
    pl: 'Najpierw nadaj aplikacji Pipeline uprawnienia wywoływania w OpenCRM.',
    nb: 'Gi Pipeline kalltilgang i OpenCRM før du kjører denne handlingen.',
  },
  onlyAdminMayMove: {
    en: 'Only workspace admins can run the OpenCRM data move.',
    de: 'Nur Workspace-Admins können die Datenübertragung nach OpenCRM starten.',
    pl: 'Tylko administratorzy przestrzeni mogą uruchomić przeniesienie danych do OpenCRM.',
    nb: 'Bare arbeidsområdeadministratorer kan kjøre dataflyttingen til OpenCRM.',
  },
  targetAccountNotFound: {
    en: 'Target account not found.',
    de: 'Zielunternehmen nicht gefunden.',
    pl: 'Nie znaleziono konta docelowego.',
    nb: 'Målkonto ble ikke funnet.',
  },
  outboundLeadNotFound: {
    en: 'Outbound lead not found.',
    de: 'Outbound-Lead nicht gefunden.',
    pl: 'Nie znaleziono leada wychodzącego.',
    nb: 'Utgående lead ble ikke funnet.',
  },
  mayContactDenied: {
    en: 'OpenCRM declined direct marketing on this channel.',
    de: 'OpenCRM hat Direktmarketing über diesen Kanal abgelehnt.',
    pl: 'OpenCRM odrzuciło marketing bezpośredni w tym kanale.',
    nb: 'OpenCRM avviste direkte markedsføring på denne kanalen.',
  },
} as const satisfies Record<string, LocalizedText>
