# Teams in the App Store (`one.openbase.teams` in App Store Connect)

What the App Store page of Teams for iPhone and iPad needs before its first version goes to App Review. The build comes from TestFlight: run the workflow "Teams iOS" by hand, then pick that build on the version page in App Store Connect. Nothing submits the App Store version yet; it is done by hand: fill in what follows, **Add for Review**, **Submit**.

Store languages: English (U.S.), German, Polish and Norwegian, the languages of the app.

## App Information

| Field | Value |
|---|---|
| Name | `Teams - OpenBase` in every language, as the app record in App Store Connect is named. The name under the icon (`CFBundleDisplayName` in `project.yml`) is the same. "Teams" is a Microsoft trademark; App Review may refuse a name that could be mistaken for Microsoft Teams (guideline 5.2.1). If it does, the name needs a decision. |
| Primary category | Business |
| Secondary category | Productivity |
| Content rights | The app shows no third-party content the developer does not own or license: **No** |
| Price | Free |

## URLs (per language)

| Field | en | de | pl | no |
|---|---|---|---|---|
| Support URL | `https://openbase.one/en/imprint` | `https://openbase.one/de/impressum` | `https://openbase.one/pl/informacje-prawne` | `https://openbase.one/nb/impressum` |
| Marketing URL | `https://openbase.one/en` | `https://openbase.one/de` | `https://openbase.one/pl` | `https://openbase.one/nb` |
| Privacy policy URL | `https://openbase.one/en/privacy` | `https://openbase.one/de/datenschutz` | `https://openbase.one/pl/polityka-prywatnosci` | `https://openbase.one/nb/personvern` |

The support URL must lead to a way to reach a person; the imprint has the contact. A support page of its own is better once the site has one.

## Age rating

Every question about violence, sexual content, profanity, drugs, gambling, horror and medical information: **None**. Unrestricted web access: **No**. User-generated content and messaging: **Yes**, chat, files and calls between people of a company workspace. Advertising: **No**.

Apple asks apps with user-generated content for a way to report and block (guideline 1.2). Teams is used inside one company's workspace; if App Review asks, answer with how a workspace deals with abuse.

## Texts

Limits: name and subtitle 30 characters, promotional text 170, keywords 100 bytes (commas, no spaces), description 4000.

### English (U.S.)

**Subtitle**

```
Chat for your workspace
```

**Promotional text**

```
Channels, direct messages and threads of all your OpenBase.one workspaces. Catch up on what you missed, start a huddle, and share from any app.
```

**Description**

```
Teams is the chat app of OpenBase.one. It brings the channels, direct messages and threads of all your workspaces into one app.

Write in public and private channels and in direct messages, reply in threads, mention people, react, and send photos, videos and files. Unread messages and mentions sit next to every channel; Activity collects mentions, replies in your threads and direct messages, and Catch up walks you through what is new. Search finds channels, people and messages you may read.

Start a huddle in a channel or a direct message, or join a meeting, right from the conversation. Set your status, mute channels you only want to look into now and then, and choose light or dark.

Share text, links, photos and files from any app straight into a channel. Messages you write while offline go out as soon as you are connected.

Your messages stay in your workspace, so the web, the Mac and Windows programs and other phones show the same.

You need an account in an OpenBase.one workspace that has Teams installed.
```

**Keywords**

```
chat,messaging,channels,team chat,direct message,threads,huddle,work,business,workspace
```

### German

**Subtitle**

```
Chat für deinen Workspace
```

**Promotional text**

```
Kanäle, Direktnachrichten und Threads all deiner OpenBase.one-Workspaces. Hol auf, was du verpasst hast, starte ein Huddle und teile aus jeder App.
```

**Description**

```
Teams ist die Chat-App von OpenBase.one. Sie bringt die Kanäle, Direktnachrichten und Threads all deiner Workspaces in eine App.

Schreibe in öffentlichen und privaten Kanälen und in Direktnachrichten, antworte in Threads, erwähne Leute, reagiere und schicke Fotos, Videos und Dateien. Ungelesenes und Erwähnungen stehen neben jedem Kanal; Aktivität sammelt Erwähnungen, Antworten in deinen Threads und Direktnachrichten, und Aufholen führt dich durch das Neue. Die Suche findet Kanäle, Leute und Nachrichten, die du lesen darfst.

Starte ein Huddle in einem Kanal oder einer Direktnachricht oder nimm an einer Besprechung teil, direkt aus der Unterhaltung. Leg deinen Status fest, schalte Kanäle stumm, in die du nur ab und zu schaust, und wähle hell oder dunkel.

Teile Text, Links, Fotos und Dateien aus jeder App direkt in einen Kanal. Was du offline schreibst, geht raus, sobald du verbunden bist.

Deine Nachrichten bleiben in deinem Workspace, also zeigen Web, die Programme für Mac und Windows und andere Telefone dasselbe.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Teams installiert ist.
```

**Keywords**

```
Chat,Messenger,Kanäle,Teamchat,Direktnachricht,Threads,Huddle,Arbeit,Büro,Workspace
```

### Polish

**Subtitle**

```
Czat dla Twojego workspace
```

**Promotional text**

```
Kanały, wiadomości bezpośrednie i wątki ze wszystkich Twoich workspace OpenBase.one. Nadrób zaległości, rozpocznij huddle i udostępniaj z każdej aplikacji.
```

**Description**

```
Teams to aplikacja czatu OpenBase.one. Zbiera kanały, wiadomości bezpośrednie i wątki ze wszystkich Twoich workspace w jednej aplikacji.

Pisz w kanałach publicznych i prywatnych oraz w wiadomościach bezpośrednich, odpowiadaj w wątkach, wspominaj osoby, reaguj i wysyłaj zdjęcia, filmy i pliki. Nieprzeczytane wiadomości i wzmianki widać przy każdym kanale; Aktywność zbiera wzmianki, odpowiedzi w Twoich wątkach i wiadomości bezpośrednie, a Nadrób zaległości prowadzi Cię przez nowości. Wyszukiwanie znajduje kanały, osoby i wiadomości, które możesz czytać.

Rozpocznij huddle w kanale lub w wiadomości bezpośredniej albo dołącz do spotkania prosto z rozmowy. Ustaw status, wycisz kanały, do których zaglądasz tylko czasem, i wybierz jasny lub ciemny wygląd.

Udostępniaj tekst, linki, zdjęcia i pliki z dowolnej aplikacji prosto do kanału. Wiadomości napisane offline wyjdą, gdy tylko połączysz się z siecią.

Wiadomości zostają w Twoim workspace, więc przeglądarka, programy na Maca i Windows oraz inne telefony pokazują to samo.

Potrzebujesz konta w workspace OpenBase.one, w którym zainstalowano Teams.
```

**Keywords**

```
czat,komunikator,kanały,czat zespołowy,wiadomość,wątki,huddle,praca,firma,workspace
```

### Norwegian

**Subtitle**

```
Chat for arbeidsområdet ditt
```

**Promotional text**

```
Kanaler, direktemeldinger og tråder fra alle OpenBase.one-arbeidsområdene dine. Ta igjen det du gikk glipp av, start en huddle og del fra hvilken som helst app.
```

**Description**

```
Teams er chatteappen i OpenBase.one. Den samler kanalene, direktemeldingene og trådene fra alle arbeidsområdene dine i én app.

Skriv i offentlige og private kanaler og i direktemeldinger, svar i tråder, nevn folk, reager, og send bilder, videoer og filer. Uleste meldinger og omtaler står ved hver kanal; Aktivitet samler omtaler, svar i trådene dine og direktemeldinger, og Ta igjen viser deg det som er nytt. Søket finner kanaler, folk og meldinger du har lov til å lese.

Start en huddle i en kanal eller en direktemelding, eller bli med i et møte, rett fra samtalen. Angi status, demp kanaler du bare ser innom av og til, og velg lyst eller mørkt.

Del tekst, lenker, bilder og filer fra hvilken som helst app rett i en kanal. Meldinger du skriver uten nett, går ut så snart du er tilkoblet.

Meldingene blir i arbeidsområdet ditt, så nettet, programmene for Mac og Windows og andre telefoner viser det samme.

Du trenger en konto i et OpenBase.one-arbeidsområde der Teams er installert.
```

**Keywords**

```
chat,meldinger,kanaler,teamchat,direktemelding,tråder,huddle,jobb,bedrift,arbeidsområde
```

## App Privacy

The answers in App Store Connect → App Privacy, the same as `Shared/PrivacyInfo.xcprivacy`. Data is collected: the app sends it to OpenBase.one, which keeps it in the workspace. Audio and video of a huddle or meeting only pass through while it runs; they count as collected because a meeting can be recorded, with a transcript.

| Data type | Linked to the person | Tracking | Purpose |
|---|---|---|---|
| Contact info: Name | yes | no | App functionality |
| Contact info: Email address | yes | no | App functionality |
| Identifiers: User ID | yes | no | App functionality |
| User content: Emails or text messages (messages) | yes | no | App functionality |
| User content: Photos or videos | yes | no | App functionality |
| User content: Audio data (recordings) | yes | no | App functionality |
| User content: Other user content (files, status, transcripts) | yes | no | App functionality |

No tracking, no advertising, no analytics, no crash reports leave the device. The launch and scrolling measurements in `Metrics.swift` stay on the device.

## App Review Information

Not localized; Apple reads English.

- **Sign-in required:** yes, with a demo account in a workspace that has **Teams installed**, a few channels with messages and at least one direct message, otherwise the reviewer sees an empty list.
- **Review notes:**

```
Teams is the chat app of OpenBase.one, a business workspace. People join a workspace that their company created on openbase.one or that an admin invited them to; the app creates no accounts and no workspaces, so there is no sign-up in the app, and accounts are closed by the workspace's admin.

To sign in: tap "Sign in with OpenBase.one". The OpenBase.one sign-in page opens; tap "Continue with email", tap "Sign in with a workspace password", then enter the demo email and password. The app returns signed in and shows the channels.
```

## Screenshots

In `screenshots/<language>/<device>/`, taken from the app's demo (`--demo`) in the simulator: `iphone` is the iPhone 17 Pro Max (6.9", 1320 × 2868), `ipad` the iPad Pro 13-inch (2064 × 2752). App Store Connect takes these two sizes for every smaller iPhone and iPad. Only English (`en`) is taken; App Store Connect shows the primary language's screenshots for German, Polish and Norwegian too.
