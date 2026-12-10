# Calendar in the App Store (`one.openbase.calendar` in App Store Connect)

What the App Store page of Calendar for iPhone and iPad needs before its first version goes to App Review. The build comes from TestFlight: run the workflow "Essentials iOS" by hand with app `calendar`, then pick that build on the version page in App Store Connect. Nothing submits the App Store version yet; it is done by hand: fill in what follows, **Add for Review**, **Submit**.

Store languages: English (U.S.), German, Polish and Norwegian, the languages of the app.

## Submitting, step by step

1. **Once for the account:** the trader status under "EU Digital Services Act" (see the Mail store page; it covers every app).
2. **The build:** run "Essentials iOS" with app `calendar` and wait until the build is in TestFlight.
3. **App Information**, **Pricing and Availability** and **App Privacy**, as below.
4. **The version page (1.0)**, in each of the four languages: texts and URLs. Once: screenshots, the build, copyright, release option and App Review Information.
5. **Add for Review**, then **Submit**. Review usually takes one to three days; the answer comes by mail and in App Store Connect.

## App Information

| Field | Value |
|---|---|
| Name | `Calendar - OpenBase` in English, Polish and Norwegian, as the app record in App Store Connect is named; `Calendar - OpenBase.one` in German, where Apple reports `Calendar - OpenBase` as already used. The name under the icon (`CFBundleDisplayName` in `project.yml`) is the same. Apple refuses a build whose name under the icon is that of one of its own apps (ITMS-90129), so a plain "Calendar" is not possible. |
| Subtitle | Empty in every language: it is optional. |
| Primary category | Productivity |
| Secondary category | Business |
| Content rights | The app shows no third-party content the developer does not own or license: **No** |

## Pricing and Availability

| Field | Value |
|---|---|
| Price | Free (USD 0, tier "Free") |
| Availability | All countries and regions except **China mainland**, which needs an ICP filing number for every app. |
| Pre-orders | No |
| Apple Silicon Mac and Apple Vision Pro | Off: the Mac has its own Calendar app, and the iPad app is not tested there. |

## URLs (per language)

| Field | en | de | pl | no |
|---|---|---|---|---|
| Support URL | `https://openbase.one/en/imprint` | `https://openbase.one/de/impressum` | `https://openbase.one/pl/informacje-prawne` | `https://openbase.one/nb/impressum` |
| Marketing URL | `https://openbase.one/en` | `https://openbase.one/de` | `https://openbase.one/pl` | `https://openbase.one/nb` |
| Privacy policy URL | `https://openbase.one/en/privacy` | `https://openbase.one/de/datenschutz` | `https://openbase.one/pl/polityka-prywatnosci` | `https://openbase.one/nb/personvern` |

The support URL must lead to a way to reach a person; the imprint has the contact. A support page of its own is better once the site has one.

## Age rating

Every question about violence, sexual content, profanity, drugs, alcohol, gambling, horror, mature themes and medical or wellness information: **None**. Unrestricted web access: **No**. Messaging and chat: **No** (events and invitations, no messages between people). User-generated content: **No**. Advertising: **No**. Parental controls and age assurance: **No**. App Store Connect calculates 4+ from these answers.

## Texts

Limits: name 30 characters, promotional text 170, keywords 100 bytes (commas, no spaces), description 4000.

### English (U.S.)

**Promotional text**

```
The calendars of all your OpenBase.one workspaces in one place. Plan with guests, see who is free and get a video meeting with every event that has guests.
```

**Description**

```
Calendar is the calendar app of OpenBase.one. See the calendars of all your workspaces in one place, or one workspace at a time.

See your day, week or month, or a list of what is coming. Plan events with a place, notes, repeats, reminders and a color. Add guests by email and see right away who is busy.

Events with guests get a video meeting. Answer invitations with Accept, Maybe or Decline, and join the meeting from the event.

Your calendars stay in your workspace and speak CalDAV, so the web and other calendar apps show the same.

You need an account in an OpenBase.one workspace with Calendar installed.
```

**Keywords**

```
calendar,schedule,events,meetings,invitations,work,business,workspace,reminders,caldav
```

### German

**Promotional text**

```
Die Kalender all deiner OpenBase.one-Workspaces an einem Ort. Plane mit Gästen, sieh, wer frei ist, und bekomme zu jedem Termin mit Gästen ein Videomeeting.
```

**Description**

```
Kalender ist die Kalender-App von OpenBase.one. Sieh die Kalender all deiner Workspaces an einem Ort oder einen Workspace nach dem anderen.

Sieh deinen Tag, deine Woche oder deinen Monat oder eine Liste dessen, was kommt. Plane Termine mit Ort, Notizen, Wiederholung, Erinnerungen und Farbe. Lade Gäste per E-Mail ein und sieh sofort, wer beschäftigt ist.

Termine mit Gästen bekommen ein Videomeeting. Beantworte Einladungen mit Zusagen, Vielleicht oder Absagen und nimm direkt aus dem Termin am Meeting teil.

Deine Kalender bleiben in deinem Workspace und sprechen CalDAV, also zeigen das Web und andere Kalender-Apps dasselbe.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Kalender installiert ist.
```

**Keywords**

```
Kalender,Termine,Planer,Meetings,Einladungen,Arbeit,Büro,Workspace,Erinnerungen,CalDAV
```

### Polish

**Promotional text**

```
Kalendarze ze wszystkich Twoich workspace OpenBase.one w jednym miejscu. Planuj z gośćmi, sprawdzaj, kto jest wolny, a wydarzenia z gośćmi dostają spotkanie wideo.
```

**Description**

```
Kalendarz to aplikacja kalendarza OpenBase.one. Przeglądaj kalendarze ze wszystkich swoich workspace w jednym miejscu albo po jednym workspace.

Przeglądaj dzień, tydzień lub miesiąc albo listę tego, co nadchodzi. Planuj wydarzenia z miejscem, notatkami, powtarzaniem, przypomnieniami i kolorem. Dodawaj gości przez e-mail i od razu sprawdzaj, kto jest zajęty.

Wydarzenia z gośćmi dostają spotkanie wideo. Odpowiadaj na zaproszenia przyciskami Akceptuj, Może lub Odrzuć i dołączaj do spotkania prosto z wydarzenia.

Kalendarze zostają w Twoim workspace i obsługują CalDAV, więc przeglądarka i inne aplikacje kalendarza pokazują to samo.

Potrzebujesz konta w workspace OpenBase.one, w którym zainstalowano Kalendarz.
```

**Keywords**

```
kalendarz,terminarz,wydarzenia,spotkania,zaproszenia,praca,firma,workspace,przypomnienia,caldav
```

### Norwegian

**Promotional text**

```
Kalenderne fra alle OpenBase.one-arbeidsområdene dine på ett sted. Planlegg med gjester, se hvem som er ledige, og få et videomøte til hver avtale med gjester.
```

**Description**

```
Kalender er kalenderappen i OpenBase.one. Se kalenderne fra alle arbeidsområdene dine på ett sted, eller ett arbeidsområde om gangen.

Se dagen, uken eller måneden, eller en liste over det som kommer. Planlegg avtaler med sted, notater, gjentakelse, påminnelser og farge. Legg til gjester med e-post og se med en gang hvem som er opptatt.

Avtaler med gjester får et videomøte. Svar på invitasjoner med Godta, Kanskje eller Avslå, og bli med i møtet rett fra avtalen.

Kalenderne blir i arbeidsområdet ditt og bruker CalDAV, så nettet og andre kalenderapper viser det samme.

Du trenger en konto i et OpenBase.one-arbeidsområde der Kalender er installert.
```

**Keywords**

```
kalender,timeplan,avtaler,møter,invitasjoner,jobb,bedrift,arbeidsområde,påminnelser,caldav
```

## Version 1.0

| Field | Value |
|---|---|
| Build | The newest TestFlight build of version 1.0 with the name `Calendar - OpenBase` under the icon (built after #2000). |
| Copyright | `2026 The Nexus Collective GmbH` |
| Release | **Manually release this version**, so it goes out when the web and the workspace are ready. |
| Phased release | Off: the first version has no existing users to protect. |
| What's New | Not shown for a first version. |
| Export compliance | Not asked: `ITSAppUsesNonExemptEncryption` is `false` in `project.yml`. The app uses only Apple's HTTPS. |
| Accessibility (nutrition labels) | Optional, leave empty for now. |

## App Privacy

The answers in App Store Connect → App Privacy, the same as `Calendar/PrivacyInfo.xcprivacy`. Data is collected: the app sends it to OpenBase.one, which keeps it in the workspace.

| Data type | Linked to the person | Tracking | Purpose |
|---|---|---|---|
| Contact info: Name | yes | no | App functionality |
| Contact info: Email address | yes | no | App functionality |
| Identifiers: User ID | yes | no | App functionality |
| User content: Other user content (events, guests, notes) | yes | no | App functionality |

No tracking, no advertising, no analytics, no crash reports leave the device.

## App Review Information

Not localized; Apple reads English.

- **Contact:** first name, last name, phone and email of the person Apple calls about the review. Entered in App Store Connect only, never here.
- **Sign-in required:** yes, with the same demo account as Mail and Meet. Its email and password go into App Store Connect only, never into the repository. Before submitting, check in that workspace:
  - **Calendar is installed**, and the account has a few events this week, some with guests. Otherwise the reviewer sees an empty calendar.
  - **Password sign-in is on** for the workspace (admins can switch it off) and the demo password works on openbase.one.
- **Review notes:**

```
Calendar is the calendar app of OpenBase.one, a business workspace. A company's workspace admin creates the accounts; the app cannot create accounts or workspaces, so there is nothing to delete in the app (guideline 5.1.1(v)). Signing in with an address that has no workspace shows "You are not in a workspace yet".

To sign in: tap "Sign in with OpenBase.one", then "Continue with email", then "Sign in with a workspace password", and enter the demo email and password.

The Google and Microsoft buttons sign in with an existing work account, so there is no Sign in with Apple (guideline 4.8, business apps).
```

### Review risks

- **Account deletion (guideline 5.1.1(v)).** Answered in the review notes: since #2016 a sign-in from the app only reaches workspaces that already exist; an address without one gets "You are not in a workspace yet" instead of a new workspace. **Submit only after #2016 is deployed.**
- **Sign in with Apple (guideline 4.8).** Answered in the review notes above. If App Review insists, the app needs Sign in with Apple on the sign-in page.

## Screenshots

In `screenshots/<language>/<device>/`, taken from the app's demo (`--demo`) in the simulator: `iphone` is the iPhone 17 Pro Max (6.9", 1320 × 2868), `ipad` the iPad Pro 13-inch (2064 × 2752). The required iPhone slot in App Store Connect is the 6.1"/6.3" display (1206 × 2622), and it scales only down, so upload copies made with `sips -z 2622 1206 <file> --out <copy>` (the aspect ratio is the same); the 13" iPad slot takes the iPad files as they are. App Store Connect uses these for every other iPhone and iPad size. Only English (`en`) is taken; App Store Connect shows the primary language's screenshots for German, Polish and Norwegian too.
