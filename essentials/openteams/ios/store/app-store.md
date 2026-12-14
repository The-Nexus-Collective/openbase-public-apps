# Teams in the App Store (`one.openbase.teams` in App Store Connect)

What the App Store page of Teams for iPhone and iPad needs before its first version goes to App Review. The build comes from TestFlight: run the workflow "Teams iOS" by hand, then pick that build on the version page in App Store Connect. Nothing submits the App Store version yet; it is done by hand: fill in what follows, **Add for Review**, **Submit**.

Store languages: English (U.S.), German, Polish and Norwegian, the languages of the app.

## Submitting, step by step

1. **Once for the account:** the trader status under "EU Digital Services Act" (see the Mail store page; it covers every app).
2. **The build:** run "Teams iOS" and wait until the build is in TestFlight.
3. **App Information**, **Pricing and Availability** and **App Privacy**, as below.
4. **The version page (1.0)**, in each of the four languages: texts and URLs. Once: screenshots, the build, copyright, release option and App Review Information.
5. **Add for Review**, then **Submit**. Review usually takes one to three days; the answer comes by mail and in App Store Connect.

## App Information

| Field | Value |
|---|---|
| Name | `Teams - OpenBase` in every language, as the app record in App Store Connect is named. The name under the icon (`CFBundleDisplayName` in `project.yml`) is the same. See "Review risks" for the trademark. |
| Subtitle | Empty in every language: it is optional. |
| Primary category | Business |
| Secondary category | Productivity |
| Content rights | The app shows no third-party content the developer does not own or license: **No** |

## Pricing and Availability

| Field | Value |
|---|---|
| Price | Free (USD 0, tier "Free") |
| Availability | All countries and regions except **China mainland**, which needs an ICP filing number for every app. |
| Pre-orders | No |
| Apple Silicon Mac and Apple Vision Pro | Off: Teams has its own Mac program, and the iPad app is not tested there. |

## URLs (per language)

| Field | en | de | pl | no |
|---|---|---|---|---|
| Support URL | `https://openbase.one/en/imprint` | `https://openbase.one/de/impressum` | `https://openbase.one/pl/informacje-prawne` | `https://openbase.one/nb/impressum` |
| Marketing URL | `https://openbase.one/en` | `https://openbase.one/de` | `https://openbase.one/pl` | `https://openbase.one/nb` |
| Privacy policy URL | `https://openbase.one/en/privacy` | `https://openbase.one/de/datenschutz` | `https://openbase.one/pl/polityka-prywatnosci` | `https://openbase.one/nb/personvern` |

The support URL must lead to a way to reach a person; the imprint has the contact. A support page of its own is better once the site has one.

## Age rating

Every question about violence, sexual content, profanity, drugs, alcohol, gambling, horror, mature themes and medical or wellness information: **None**. Unrestricted web access: **No**. Messaging and chat: **Yes**, chat, files and calls between the people of a company workspace. User-generated content: **No**: Apple means content shared widely with many people, and a message reaches only the people of one workspace. Advertising: **No**. Parental controls and age assurance: **No**. App Store Connect calculates 4+ from these answers.

## Texts

Limits: name 30 characters, promotional text 170, keywords 100 bytes (commas, no spaces), description 4000.

### English (U.S.)

**Promotional text**

```
Channels, direct messages and threads of all your OpenBase.one workspaces. Catch up on what you missed, start a huddle, and share from any app.
```

**Description**

```
Teams is the chat app of OpenBase.one. The channels, direct messages and threads of all your workspaces in one app.

Write in channels and direct messages, reply in threads, mention people, react, and send photos, videos and files. Activity collects mentions and replies, and Catch up shows you what is new.

Start a huddle or join a meeting right from the conversation. Share from any app straight into a channel; messages written offline go out once you are connected.

Your messages stay in your workspace, so the web, the Mac and Windows programs and other phones show the same.

You need an account in an OpenBase.one workspace with Teams installed.
```

**Keywords**

```
chat,messaging,channels,team chat,direct message,threads,huddle,work,business,workspace
```

### German

**Promotional text**

```
Kanäle, Direktnachrichten und Threads all deiner OpenBase.one-Workspaces. Hol auf, was du verpasst hast, starte ein Huddle und teile aus jeder App.
```

**Description**

```
Teams ist die Chat-App von OpenBase.one. Die Kanäle, Direktnachrichten und Threads all deiner Workspaces in einer App.

Schreibe in Kanälen und Direktnachrichten, antworte in Threads, erwähne Leute, reagiere und schicke Fotos, Videos und Dateien. Aktivität sammelt Erwähnungen und Antworten, und Aufholen zeigt dir, was neu ist.

Starte ein Huddle oder nimm an einer Besprechung teil, direkt aus der Unterhaltung. Teile aus jeder App direkt in einen Kanal; was du offline schreibst, geht raus, sobald du verbunden bist.

Deine Nachrichten bleiben in deinem Workspace, also zeigen das Web, die Programme für Mac und Windows und andere Telefone dasselbe.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Teams installiert ist.
```

**Keywords**

```
Chat,Messenger,Kanäle,Teamchat,Direktnachricht,Threads,Huddle,Arbeit,Büro,Workspace
```

### Polish

**Promotional text**

```
Kanały, wiadomości bezpośrednie i wątki ze wszystkich Twoich workspace OpenBase.one. Nadrób zaległości, rozpocznij huddle i udostępniaj z każdej aplikacji.
```

**Description**

```
Teams to aplikacja czatu OpenBase.one. Kanały, wiadomości bezpośrednie i wątki ze wszystkich Twoich workspace w jednej aplikacji.

Pisz w kanałach i wiadomościach bezpośrednich, odpowiadaj w wątkach, wspominaj osoby, reaguj i wysyłaj zdjęcia, filmy i pliki. Aktywność zbiera wzmianki i odpowiedzi, a Nadrób zaległości pokazuje, co nowego.

Rozpocznij huddle lub dołącz do spotkania prosto z rozmowy. Udostępniaj z dowolnej aplikacji prosto do kanału; wiadomości napisane offline wyjdą, gdy tylko połączysz się z siecią.

Wiadomości zostają w Twoim workspace, więc przeglądarka, programy na Maca i Windows oraz inne telefony pokazują to samo.

Potrzebujesz konta w workspace OpenBase.one, w którym zainstalowano Teams.
```

**Keywords**

```
czat,komunikator,kanały,czat zespołowy,wiadomość,wątki,huddle,praca,firma,workspace
```

### Norwegian

**Promotional text**

```
Kanaler, direktemeldinger og tråder fra alle OpenBase.one-arbeidsområdene dine. Ta igjen det du gikk glipp av, start en huddle og del fra hvilken som helst app.
```

**Description**

```
Teams er chatteappen i OpenBase.one. Kanalene, direktemeldingene og trådene fra alle arbeidsområdene dine i én app.

Skriv i kanaler og direktemeldinger, svar i tråder, nevn folk, reager, og send bilder, videoer og filer. Aktivitet samler omtaler og svar, og Ta igjen viser deg det som er nytt.

Start en huddle eller bli med i et møte rett fra samtalen. Del fra hvilken som helst app rett i en kanal; meldinger du skriver uten nett, går ut så snart du er tilkoblet.

Meldingene blir i arbeidsområdet ditt, så nettet, programmene for Mac og Windows og andre telefoner viser det samme.

Du trenger en konto i et OpenBase.one-arbeidsområde der Teams er installert.
```

**Keywords**

```
chat,meldinger,kanaler,teamchat,direktemelding,tråder,huddle,jobb,bedrift,arbeidsområde
```

## Version 1.0

| Field | Value |
|---|---|
| Build | The newest TestFlight build of version 1.0 from "Teams iOS" with the name `Teams - OpenBase` under the icon (built after #2000). |
| Copyright | `2026 The Nexus Collective GmbH` |
| Release | **Manually release this version**, so it goes out when the web and the workspace are ready. |
| Phased release | Off: the first version has no existing users to protect. |
| What's New | Not shown for a first version. |
| Export compliance | Not asked: `ITSAppUsesNonExemptEncryption` is `false` in `project.yml`. The app uses only Apple's HTTPS and WebRTC media encryption, which Apple counts as exempt. |
| Accessibility (nutrition labels) | Optional, leave empty for now. |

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

- **Contact:** first name, last name, phone and email of the person Apple calls about the review. Entered in App Store Connect only, never here.
- **Sign-in required:** yes, with the same demo account as Mail, Calendar and Meet. Its email and password go into App Store Connect only, never into the repository. Before submitting, check in that workspace:
  - **Teams is installed**, with a few channels that have messages and at least one direct message. Otherwise the reviewer sees an empty list.
  - **Password sign-in is on** for the workspace (admins can switch it off) and the demo password works on openbase.one.
- **Review notes:** the answers to App Review's questions for a new app (guideline 2.1, "Information Needed"), numbered as Apple asked them for Mail and Calendar. Apple wants them in the reply in App Store Connect and in this field, for every submission. The field takes at most 4000 characters.

```
1. SCREEN RECORDING
Attached to our reply in App Store Connect: recorded on an iPhone with the latest iOS, starting at launch: sign-in with the demo account, the channels, reading and writing in a channel, a thread, a reaction, sending a photo, a direct message, reporting a message, blocking a person, the question before the assistant receives anything, a huddle and sign-out.
- Account registration and deletion: the app has no registration. Accounts belong to a company's OpenBase.one workspace; the company creates it on openbase.one and its admin invites people. The sign-in sheet in the app offers sign-in only; an address without a workspace gets "You are not in a workspace yet", so no account can be created from the app. Admins invite and remove people in the workspace's Admin > Team.
- User content: people of one company write to each other in channels and direct messages. Every message of someone else has "Report" in its long-press menu: the workspace's admins are notified with the message, who wrote it, who reported it and the reason; the author is not told. Every profile (tap a name or picture) has "Block": the blocked person's messages are hidden and no longer notify or count as unread. Authors and channel admins delete messages; workspace admins remove people from the workspace.
- Paid content: none.

2. PURPOSE AND AUDIENCE
Teams is the chat app of OpenBase.one, a workspace platform any company can sign up for on openbase.one (mail, calendars, files, chat and other business apps). It is for the people who work in such a workspace: channels and direct messages with their colleagues, threads, reactions, mentions, files, and huddles (voice and video calls). Messages written offline are sent once the connection returns. The same conversations show on the web and in the Mac and Windows programs.

3. SETUP
Use the demo account in Sign-In Information. Launch the app, tap "Sign in with OpenBase.one"; the sign-in page opens in the system sheet. Tap "Continue with email", then "Sign in with a workspace password", and enter the demo email and password. The app opens on the channels of the demo workspace. Tap a channel to read and write; long-press a message to react, reply in a thread, pin, report it or ask the assistant about it. Tap a person's name or picture for their profile with Message, Huddle and Block. The headphones button in a conversation starts a huddle. The assistant is at the top of Direct messages. The workspace name at the top left opens status, workspaces and Sign out. No sample files are needed.

4. EXTERNAL SERVICES
- OpenBase.one, our own platform (hosted on DigitalOcean): accounts, sign-in, messages and files. It also fetches the title and picture of links in messages, so the phone does not.
- LiveKit, on our own servers: audio and video of huddles.
- Apple Push Notification service: notifications for messages and mentions; PushKit VoIP pushes ring incoming huddles through CallKit.
- Sign-in page: email code or password, or Google or Microsoft sign-in where the company uses them; Cloudflare Turnstile protects the form against bots.
- AI: nothing goes to an AI until the person agrees. The first time they write to the assistant, the app asks "Send to the AI?", names Anthropic's Claude and OpenRouter and what is sent, and offers "Turn on" and "Not now". Only after "Turn on" is what they write to the assistant, and when they ask about a conversation its newest messages, sent to Anthropic's Claude through OpenRouter. Nothing is used for advertising or tracking.

5. REGIONS
The app works the same in all regions where it is offered (all but China), in English, German, Polish and Norwegian.

6. REGULATED INDUSTRY
Not applicable. The app shows no protected third-party material.

7. IN-APP PURCHASE
None. The app is free and offers nothing to buy. Companies pay for their workspace with OpenBase.one directly, outside the app.
```

The recording is made by hand on an iPhone with the TestFlight build and the demo account, in the order the notes list, starting with launching the app. Before submitting, check that the demo workspace has a second person who wrote messages (to report and block) and that the assistant is on.

### Review risks

- **Account deletion (guideline 5.1.1(v)).** Answered in the review notes: since #2016 a sign-in from the app only reaches workspaces that already exist; an address without one gets "You are not in a workspace yet" instead of a new workspace.
- **Sign in with Apple (guideline 4.8).** The sign-in page offers Google and Microsoft, which sign in with an existing work account; Apple allows that for business apps without Sign in with Apple. If App Review asks, answer that way; if it insists, the app needs Sign in with Apple on the sign-in page.
- **The name (guideline 5.2.1).** "Teams" is a Microsoft trademark; App Review may refuse a name that could be mistaken for Microsoft Teams. If it does, the name needs a decision.
- **Reporting and blocking (guideline 1.2).** Answered in the review notes (point 1): "Report" on every message of someone else notifies the workspace admins, and "Block" on every profile hides that person's messages (rules R35 and R36 in `domain.md`).
- **AI without consent (guideline 5.1.2(i)).** Mail was rejected for it. Teams asks "Send to the AI?" before the assistant sends anything (point 4 of the notes).

## Screenshots

In `screenshots/<language>/<device>/`, taken from the app's demo (`--demo`) in the simulator: `iphone` is the iPhone 17 Pro Max (6.9", 1320 × 2868), `ipad` the iPad Pro 13-inch (2064 × 2752). The required iPhone slot in App Store Connect is the 6.1"/6.3" display (1206 × 2622), and it scales only down, so upload copies made with `sips -z 2622 1206 <file> --out <copy>` (the aspect ratio is the same); the 13" iPad slot takes the iPad files as they are. App Store Connect uses these for every other iPhone and iPad size. Only English (`en`) is taken; App Store Connect shows the primary language's screenshots for German, Polish and Norwegian too.
