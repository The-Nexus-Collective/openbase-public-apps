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
    intro: 'OpenBuild is the program for building the apps of your workspace on your own computer. You describe what your team needs, a coding agent builds it as an OpenBase.one app, tests it and shows it to you while it works.',
    how: 'How it works',
    step1: 'Sign in with the OpenBase.one launcher; OpenBuild uses the same sign-in and shows your workspaces on the left.',
    step2: 'Start a new app or pick one of yours, and say in your own words what it should do.',
    step3: 'The agent asks what it needs to know, builds, tests and shows you the app as it grows.',
    step4: 'When you are happy, publish it in OpenBase.one, or ask an admin to.',
    who: 'Who may build',
    whoText: 'Admins always. Other members as far as an admin allows it under Admin → Builder keys: everyone, or selected groups and people. The model costs come from the workspace credit.',
    get: 'Get OpenBuild',
    getText: 'Install OpenBuild from this page of the App Store with the OpenBase.one launcher, on macOS or Windows.',
    builtOn: 'OpenBuild is based on OpenCode (MIT) and builds nothing but OpenBase.one apps.',
  },
  de: {
    title: 'OpenBuild',
    subtitle: 'Apps auf deinem Computer bauen',
    intro: 'OpenBuild ist das Programm, mit dem du die Apps deines Workspaces auf deinem eigenen Computer baust. Du beschreibst, was dein Team braucht, ein Coding-Agent baut daraus eine OpenBase.one-App, testet sie und zeigt sie dir, während er arbeitet.',
    how: 'So funktioniert es',
    step1: 'Melde dich im OpenBase.one-Launcher an; OpenBuild nutzt dieselbe Anmeldung und zeigt deine Workspaces links.',
    step2: 'Beginne eine neue App oder wähle eine deiner Apps und sag in deinen Worten, was sie können soll.',
    step3: 'Der Agent fragt, was er wissen muss, baut, testet und zeigt dir die App, während sie wächst.',
    step4: 'Wenn sie passt, veröffentlichst du sie in OpenBase.one oder bittest einen Admin darum.',
    who: 'Wer bauen darf',
    whoText: 'Admins immer. Andere Mitglieder, soweit ein Admin es unter Admin → Builder-Keys erlaubt: alle oder ausgewählte Gruppen und Personen. Die Modellkosten gehen vom Guthaben des Workspaces ab.',
    get: 'OpenBuild holen',
    getText: 'Installiere OpenBuild von dieser Seite des App Stores mit dem OpenBase.one-Launcher, auf macOS oder Windows.',
    builtOn: 'OpenBuild basiert auf OpenCode (MIT) und baut nur OpenBase.one-Apps.',
  },
  pl: {
    title: 'OpenBuild',
    subtitle: 'Buduj aplikacje na swoim komputerze',
    intro: 'OpenBuild to program do budowania aplikacji twojej przestrzeni roboczej na własnym komputerze. Opisujesz, czego potrzebuje twój zespół, a agent programistyczny buduje z tego aplikację OpenBase.one, testuje ją i pokazuje ci w trakcie pracy.',
    how: 'Jak to działa',
    step1: 'Zaloguj się w programie uruchamiającym OpenBase.one; OpenBuild korzysta z tego samego logowania i pokazuje twoje przestrzenie robocze po lewej.',
    step2: 'Zacznij nową aplikację lub wybierz jedną ze swoich i powiedz własnymi słowami, co ma robić.',
    step3: 'Agent pyta o to, co musi wiedzieć, buduje, testuje i pokazuje ci aplikację, gdy rośnie.',
    step4: 'Gdy jest gotowa, opublikuj ją w OpenBase.one albo poproś o to administratora.',
    who: 'Kto może budować',
    whoText: 'Administratorzy zawsze. Inni członkowie w zakresie, na jaki pozwoli administrator w Administracja → Klucze buildera: wszyscy albo wybrane grupy i osoby. Koszty modeli pokrywa saldo przestrzeni roboczej.',
    get: 'Pobierz OpenBuild',
    getText: 'Zainstaluj OpenBuild z tej strony App Store za pomocą programu uruchamiającego OpenBase.one, na macOS lub Windows.',
    builtOn: 'OpenBuild opiera się na OpenCode (MIT) i buduje wyłącznie aplikacje OpenBase.one.',
  },
  nb: {
    title: 'OpenBuild',
    subtitle: 'Bygg apper på datamaskinen din',
    intro: 'OpenBuild er programmet for å bygge appene i arbeidsområdet ditt på din egen datamaskin. Du beskriver hva teamet ditt trenger, en kodeagent bygger det som en OpenBase.one-app, tester den og viser den til deg mens den jobber.',
    how: 'Slik fungerer det',
    step1: 'Logg inn i OpenBase.one-starteren; OpenBuild bruker den samme innloggingen og viser arbeidsområdene dine til venstre.',
    step2: 'Start en ny app eller velg en av dine, og si med egne ord hva den skal gjøre.',
    step3: 'Agenten spør om det den trenger å vite, bygger, tester og viser deg appen mens den vokser.',
    step4: 'Når du er fornøyd, publiserer du den i OpenBase.one, eller ber en administrator om det.',
    who: 'Hvem som kan bygge',
    whoText: 'Administratorer alltid. Andre medlemmer så langt en administrator tillater det under Admin → Byggenøkler: alle, eller utvalgte grupper og personer. Modellkostnadene trekkes fra arbeidsområdets kreditt.',
    get: 'Hent OpenBuild',
    getText: 'Installer OpenBuild fra denne siden i App Store med OpenBase.one-starteren, på macOS eller Windows.',
    builtOn: 'OpenBuild er basert på OpenCode (MIT) og bygger bare OpenBase.one-apper.',
  },
}

export function stringsFor(locale: string | undefined): Strings {
  const lang = (locale ?? 'en').toLowerCase().split('-')[0] ?? 'en'
  if (lang === 'no' || lang === 'nn') return STRINGS.nb
  return STRINGS[lang as keyof typeof STRINGS] ?? STRINGS.en
}

/** Every language the app speaks, for the completeness test. */
export const LANGUAGES = Object.keys(STRINGS) as (keyof typeof STRINGS)[]
