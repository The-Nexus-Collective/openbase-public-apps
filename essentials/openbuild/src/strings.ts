export type Strings = {
  title: string
  subtitle: string
  intro: string
  how: string
  step1: string
  step2: string
  step3: string
  step4: string
  who: string
  whoText: string
  get: string
  getText: string
  builtOn: string
}

const STRINGS: Record<'en' | 'de' | 'pl' | 'nb', Strings> = {
  en: {
    title: 'OpenBuild',
    subtitle: 'Build apps on your computer',
    intro: 'OpenBuild is the program for building the apps and websites of your workspace on your own computer. You describe what your team needs, a coding agent builds it as an OpenBase.one app or an OpenWebsite site, tests it and shows it to you while it works.',
    how: 'How it works',
    step1: 'Sign in with the OpenBase.one launcher; OpenBuild uses the same sign-in and shows your workspaces on the left.',
    step2: 'Start a new app or pick one of yours — or a website from OpenWebsite — and say in your own words what it should do.',
    step3: 'The agent asks what it needs to know, builds, tests and shows you the preview as it grows.',
    step4: 'When you are happy, publish an app in OpenBase.one, or go live with a website through OpenWebsite (domains, history and rights stay there).',
    who: 'Who may build',
    whoText: 'Admins always. Other members as far as an admin allows it under Admin → Builder keys: everyone, or selected groups and people. Websites also need change rights in OpenWebsite. The model costs come from the workspace credit.',
    get: 'Get OpenBuild',
    getText: 'Install OpenBuild from this page of the App Store with the OpenBase.one launcher, on macOS or Windows.',
    builtOn: 'OpenBuild is based on OpenCode (MIT) and builds OpenBase.one apps and OpenWebsite sites.',
  },
  de: {
    title: 'OpenBuild',
    subtitle: 'Apps auf deinem Computer bauen',
    intro: 'OpenBuild ist das Programm, mit dem du die Apps und Websites deines Workspaces auf deinem eigenen Computer baust. Du beschreibst, was dein Team braucht, ein Coding-Agent baut daraus eine OpenBase.one-App oder eine OpenWebsite-Website, testet sie und zeigt sie dir, während er arbeitet.',
    how: 'So funktioniert es',
    step1: 'Melde dich im OpenBase.one-Launcher an; OpenBuild nutzt dieselbe Anmeldung und zeigt deine Workspaces links.',
    step2: 'Beginne eine neue App oder wähle eine deiner Apps — oder eine Website aus OpenWebsite — und sag in deinen Worten, was sie können soll.',
    step3: 'Der Agent fragt, was er wissen muss, baut, testet und zeigt dir die Vorschau, während sie wächst.',
    step4: 'Wenn sie passt, veröffentlichst du eine App in OpenBase.one oder schaltest eine Website über OpenWebsite live (Domains, Verlauf und Rechte bleiben dort).',
    who: 'Wer bauen darf',
    whoText: 'Admins immer. Andere Mitglieder, soweit ein Admin es unter Admin → Builder-Keys erlaubt: alle oder ausgewählte Gruppen und Personen. Websites brauchen zusätzlich Änderungsrecht in OpenWebsite. Die Modellkosten gehen vom Guthaben des Workspaces ab.',
    get: 'OpenBuild holen',
    getText: 'Installiere OpenBuild von dieser Seite des App Stores mit dem OpenBase.one-Launcher, auf macOS oder Windows.',
    builtOn: 'OpenBuild basiert auf OpenCode (MIT) und baut OpenBase.one-Apps und OpenWebsite-Websites.',
  },
  pl: {
    title: 'OpenBuild',
    subtitle: 'Buduj aplikacje na swoim komputerze',
    intro: 'OpenBuild to program do budowania aplikacji i witryn twojej przestrzeni roboczej na własnym komputerze. Opisujesz, czego potrzebuje twój zespół, a agent programistyczny buduje z tego aplikację OpenBase.one lub witrynę OpenWebsite, testuje ją i pokazuje ci w trakcie pracy.',
    how: 'Jak to działa',
    step1: 'Zaloguj się w programie uruchamiającym OpenBase.one; OpenBuild korzysta z tego samego logowania i pokazuje twoje przestrzenie robocze po lewej.',
    step2: 'Zacznij nową aplikację lub wybierz jedną ze swoich — albo witrynę z OpenWebsite — i powiedz własnymi słowami, co ma robić.',
    step3: 'Agent pyta o to, co musi wiedzieć, buduje, testuje i pokazuje ci podgląd, gdy rośnie.',
    step4: 'Gdy jest gotowa, opublikuj aplikację w OpenBase.one albo włącz witrynę na żywo przez OpenWebsite (domeny, historia i uprawnienia zostają tam).',
    who: 'Kto może budować',
    whoText: 'Administratorzy zawsze. Inni członkowie w zakresie, na jaki pozwoli administrator w Administracja → Klucze buildera: wszyscy albo wybrane grupy i osoby. Witryny wymagają też prawa zmiany w OpenWebsite. Koszty modeli pokrywa saldo przestrzeni roboczej.',
    get: 'Pobierz OpenBuild',
    getText: 'Zainstaluj OpenBuild z tej strony App Store za pomocą programu uruchamiającego OpenBase.one, na macOS lub Windows.',
    builtOn: 'OpenBuild opiera się na OpenCode (MIT) i buduje aplikacje OpenBase.one oraz witryny OpenWebsite.',
  },
  nb: {
    title: 'OpenBuild',
    subtitle: 'Bygg apper på datamaskinen din',
    intro: 'OpenBuild er programmet for å bygge appene og nettstedene i arbeidsområdet ditt på din egen datamaskin. Du beskriver hva teamet ditt trenger, en kodeagent bygger det som en OpenBase.one-app eller et OpenWebsite-nettsted, tester det og viser det til deg mens den jobber.',
    how: 'Slik fungerer det',
    step1: 'Logg inn i OpenBase.one-starteren; OpenBuild bruker den samme innloggingen og viser arbeidsområdene dine til venstre.',
    step2: 'Start en ny app eller velg en av dine — eller et nettsted fra OpenWebsite — og si med egne ord hva den skal gjøre.',
    step3: 'Agenten spør om det den trenger å vite, bygger, tester og viser deg forhåndsvisningen mens den vokser.',
    step4: 'Når du er fornøyd, publiserer du en app i OpenBase.one, eller går live med et nettsted via OpenWebsite (domener, historikk og rettigheter blir der).',
    who: 'Hvem som kan bygge',
    whoText: 'Administratorer alltid. Andre medlemmer så langt en administrator tillater det under Admin → Byggenøkler: alle, eller utvalgte grupper og personer. Nettsteder trenger også endringsrett i OpenWebsite. Modellkostnadene trekkes fra arbeidsområdets kreditt.',
    get: 'Hent OpenBuild',
    getText: 'Installer OpenBuild fra denne siden i App Store med OpenBase.one-starteren, på macOS eller Windows.',
    builtOn: 'OpenBuild er basert på OpenCode (MIT) og bygger OpenBase.one-apper og OpenWebsite-nettsteder.',
  },
}

export function stringsFor(locale: string | undefined): Strings {
  const lang = (locale ?? 'en').toLowerCase().split('-')[0] ?? 'en'
  if (lang === 'no' || lang === 'nn') return STRINGS.nb
  return STRINGS[lang as keyof typeof STRINGS] ?? STRINGS.en
}

/** Every language the app speaks, for the completeness test. */
export const LANGUAGES = Object.keys(STRINGS) as (keyof typeof STRINGS)[]
