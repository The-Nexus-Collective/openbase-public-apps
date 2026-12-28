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
    intro: 'OpenBuild is the program for building the apps and websites of your workspace on your own computer. You describe what your team needs, a coding agent builds it as an app or a website, tests it and shows it to you while it works.',
    how: 'How it works',
    step1: 'Sign in with the OpenBase.one launcher; OpenBuild uses the same sign-in and shows your workspaces on the left.',
    step2: 'Start a chat and say in your own words what you need. The agent finds out which apps and websites it takes, and asks before it changes one you already have.',
    step3: 'The agent asks what it needs to know, builds, tests and shows you the preview as it grows.',
    step4: 'When you are happy, publish it. The overview shows what is not live yet. Roles and data access are in OpenBase.one.',
    who: 'Who may build',
    whoText: 'Admins always. Other members as far as an admin allows it under Admin → Builder keys: everyone, or selected groups and people. A website is changed by the people responsible for it. The model costs come from the workspace credit.',
    get: 'Get OpenBuild',
    getText: 'Install OpenBuild from this page of the App Store with the OpenBase.one launcher, on macOS or Windows.',
    builtOn: 'OpenBuild is based on OpenCode (MIT) and builds OpenBase.one apps and websites.',
  },
  de: {
    title: 'OpenBuild',
    subtitle: 'Apps auf deinem Computer bauen',
    intro: 'OpenBuild ist das Programm, mit dem du die Apps und Websites deines Workspaces auf deinem eigenen Computer baust. Du beschreibst, was dein Team braucht, ein Coding-Agent baut daraus eine App oder eine Website, testet sie und zeigt sie dir, während er arbeitet.',
    how: 'So funktioniert es',
    step1: 'Melde dich im OpenBase.one-Launcher an; OpenBuild nutzt dieselbe Anmeldung und zeigt deine Workspaces links.',
    step2: 'Beginne einen Chat und sag in deinen Worten, was du brauchst. Der Agent findet heraus, welche Apps und Websites es dafür braucht, und fragt, bevor er eine bestehende ändert.',
    step3: 'Der Agent fragt, was er wissen muss, baut, testet und zeigt dir die Vorschau, während sie wächst.',
    step4: 'Wenn es passt, veröffentlichst du es. Die Übersicht zeigt, was noch nicht live ist. Rollen und Datenzugriff findest du in OpenBase.one.',
    who: 'Wer bauen darf',
    whoText: 'Admins immer. Andere Mitglieder, soweit ein Admin es unter Admin → Builder-Keys erlaubt: alle oder ausgewählte Gruppen und Personen. Eine Website ändern die Personen, die für sie verantwortlich sind. Die Modellkosten gehen vom Guthaben des Workspaces ab.',
    get: 'OpenBuild holen',
    getText: 'Installiere OpenBuild von dieser Seite des App Stores mit dem OpenBase.one-Launcher, auf macOS oder Windows.',
    builtOn: 'OpenBuild basiert auf OpenCode (MIT) und baut OpenBase.one-Apps und Websites.',
  },
  pl: {
    title: 'OpenBuild',
    subtitle: 'Buduj aplikacje na swoim komputerze',
    intro: 'OpenBuild to program do budowania aplikacji i witryn twojej przestrzeni roboczej na własnym komputerze. Opisujesz, czego potrzebuje twój zespół, a agent programistyczny buduje z tego aplikację lub witrynę, testuje ją i pokazuje ci w trakcie pracy.',
    how: 'Jak to działa',
    step1: 'Zaloguj się w programie uruchamiającym OpenBase.one; OpenBuild korzysta z tego samego logowania i pokazuje twoje przestrzenie robocze po lewej.',
    step2: 'Rozpocznij czat i powiedz własnymi słowami, czego potrzebujesz. Agent ustali, jakich aplikacji i witryn to wymaga, i zapyta, zanim zmieni istniejącą.',
    step3: 'Agent pyta o to, co musi wiedzieć, buduje, testuje i pokazuje ci podgląd, gdy rośnie.',
    step4: 'Gdy wszystko pasuje, publikujesz. Przegląd pokazuje, co nie jest jeszcze opublikowane. Role i dostęp do danych znajdziesz w OpenBase.one.',
    who: 'Kto może budować',
    whoText: 'Administratorzy zawsze. Inni członkowie w zakresie, na jaki pozwoli administrator w Administracja → Klucze buildera: wszyscy albo wybrane grupy i osoby. Witrynę zmieniają osoby, które za nią odpowiadają. Koszty modeli pokrywa saldo przestrzeni roboczej.',
    get: 'Pobierz OpenBuild',
    getText: 'Zainstaluj OpenBuild z tej strony App Store za pomocą programu uruchamiającego OpenBase.one, na macOS lub Windows.',
    builtOn: 'OpenBuild opiera się na OpenCode (MIT) i buduje aplikacje OpenBase.one oraz witryny.',
  },
  nb: {
    title: 'OpenBuild',
    subtitle: 'Bygg apper på datamaskinen din',
    intro: 'OpenBuild er programmet for å bygge appene og nettstedene i arbeidsområdet ditt på din egen datamaskin. Du beskriver hva teamet ditt trenger, en kodeagent bygger det som en app eller et nettsted, tester det og viser det til deg mens den jobber.',
    how: 'Slik fungerer det',
    step1: 'Logg inn i OpenBase.one-starteren; OpenBuild bruker den samme innloggingen og viser arbeidsområdene dine til venstre.',
    step2: 'Start en chat og si med egne ord hva du trenger. Agenten finner ut hvilke apper og nettsteder det krever, og spør før den endrer en du allerede har.',
    step3: 'Agenten spør om det den trenger å vite, bygger, tester og viser deg forhåndsvisningen mens den vokser.',
    step4: 'Når du er fornøyd, publiserer du. Oversikten viser hva som ikke er publisert ennå. Roller og datatilgang finner du i OpenBase.one.',
    who: 'Hvem som kan bygge',
    whoText: 'Administratorer alltid. Andre medlemmer så langt en administrator tillater det under Admin → Byggenøkler: alle, eller utvalgte grupper og personer. Et nettsted endres av dem som er ansvarlige for det. Modellkostnadene trekkes fra arbeidsområdets kreditt.',
    get: 'Hent OpenBuild',
    getText: 'Installer OpenBuild fra denne siden i App Store med OpenBase.one-starteren, på macOS eller Windows.',
    builtOn: 'OpenBuild er basert på OpenCode (MIT) og bygger OpenBase.one-apper og nettsteder.',
  },
}

export function stringsFor(locale: string | undefined): Strings {
  const lang = (locale ?? 'en').toLowerCase().split('-')[0] ?? 'en'
  if (lang === 'no' || lang === 'nn') return STRINGS.nb
  return STRINGS[lang as keyof typeof STRINGS] ?? STRINGS.en
}

/** Every language the app speaks, for the completeness test. */
export const LANGUAGES = Object.keys(STRINGS) as (keyof typeof STRINGS)[]
