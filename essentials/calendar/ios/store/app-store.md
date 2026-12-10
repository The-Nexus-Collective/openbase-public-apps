# Calendar in the App Store (`one.openbase.calendar` in App Store Connect)

What the App Store page of Calendar for iPhone and iPad needs before its first version goes to App Review. The build comes from TestFlight: run the workflow "Essentials iOS" by hand with app `calendar`, then pick that build on the version page in App Store Connect. Nothing submits the App Store version yet; it is done by hand: fill in what follows, **Add for Review**, **Submit**.

Store languages: English (U.S.), German, Polish and Norwegian, the languages of the app.

## App Information

| Field | Value |
|---|---|
| Name | `Calendar - OpenBase` in every language, as the app record in App Store Connect is named. The name under the icon (`CFBundleDisplayName` in `project.yml`) is the same. Apple refuses a build whose name under the icon is that of one of its own apps (ITMS-90129), so a plain "Calendar" is not possible. |
| Primary category | Productivity |
| Secondary category | Business |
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

Every question about violence, sexual content, profanity, drugs, gambling, horror and medical information: **None**. Unrestricted web access: **No**. User-generated content and messaging: **No** (events and invitations, no messages between people). Advertising: **No**.

## Texts

Limits: name and subtitle 30 characters, promotional text 170, keywords 100 bytes (commas, no spaces), description 4000.

### English (U.S.)

**Subtitle**

```
Your calendars and your team's
```

**Promotional text**

```
The calendars of all your OpenBase.one workspaces in one place. Plan with guests, see who is free and get a video meeting with every event that has guests.
```

**Description**

```
Calendar is the calendar app of OpenBase.one. It shows the calendars of all your workspaces in one place, or one workspace at a time.

See your day, week or month, or a list of what is coming. Plan events with a location, notes, repetition, reminders and a colour. Add guests by email and see right away who is busy; events with guests get a video meeting, and guests from outside get the invitation by email with a link to join.

Answer invitations with Accept, Maybe or Decline, join the video meeting from the event, and open the location in Maps. Search finds events across your calendars. Settings keep your time zone, the first day of the week, the default event duration and the default notification.

Your calendars stay in your workspace and speak CalDAV, so the web, desktop calendar programs and other phones show the same.

You need an account in an OpenBase.one workspace that has Calendar installed.
```

**Keywords**

```
calendar,schedule,events,meetings,invitations,work,business,workspace,reminders,caldav
```

### German

**Subtitle**

```
Deine Kalender, dein Team
```

**Promotional text**

```
Die Kalender all deiner OpenBase.one-Workspaces an einem Ort. Plane mit Gästen, sieh, wer frei ist, und bekomme zu jedem Termin mit Gästen ein Videomeeting.
```

**Description**

```
Kalender ist die Kalender-App von OpenBase.one. Sie zeigt die Kalender all deiner Workspaces an einem Ort oder einen Workspace nach dem anderen.

Sieh deinen Tag, deine Woche oder deinen Monat oder eine Liste dessen, was kommt. Plane Termine mit Ort, Notizen, Wiederholung, Erinnerungen und Farbe. Lade Gäste per E-Mail ein und sieh sofort, wer beschäftigt ist; Termine mit Gästen bekommen ein Videomeeting, und Gäste von außen bekommen die Einladung per E-Mail mit einem Link zum Teilnehmen.

Beantworte Einladungen mit Zusagen, Vielleicht oder Absagen, nimm am Videomeeting direkt aus dem Termin teil und öffne den Ort in Karten. Die Suche findet Termine in all deinen Kalendern. In den Einstellungen legst du Zeitzone, ersten Wochentag, Standarddauer und Standardmitteilung fest.

Deine Kalender bleiben in deinem Workspace und sprechen CalDAV, also zeigen Web, Kalenderprogramme und andere Telefone dasselbe.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Kalender installiert ist.
```

**Keywords**

```
Kalender,Termine,Planer,Meetings,Einladungen,Arbeit,Büro,Workspace,Erinnerungen,CalDAV
```

### Polish

**Subtitle**

```
Twoje kalendarze i zespołu
```

**Promotional text**

```
Kalendarze ze wszystkich Twoich workspace OpenBase.one w jednym miejscu. Planuj z gośćmi, sprawdzaj, kto jest wolny, a wydarzenia z gośćmi dostają spotkanie wideo.
```

**Description**

```
Kalendarz to aplikacja kalendarza OpenBase.one. Pokazuje kalendarze ze wszystkich Twoich workspace w jednym miejscu albo po jednym workspace.

Przeglądaj dzień, tydzień lub miesiąc albo listę tego, co nadchodzi. Planuj wydarzenia z miejscem, notatkami, powtarzaniem, przypomnieniami i kolorem. Dodawaj gości przez e-mail i od razu sprawdzaj, kto jest zajęty; wydarzenia z gośćmi dostają spotkanie wideo, a goście z zewnątrz otrzymują zaproszenie e-mailem z linkiem do dołączenia.

Odpowiadaj na zaproszenia: Akceptuj, Może lub Odrzuć, dołączaj do spotkania wideo prosto z wydarzenia i otwieraj miejsce w Mapach. Wyszukiwanie znajduje wydarzenia we wszystkich kalendarzach. W ustawieniach ustawisz strefę czasową, pierwszy dzień tygodnia, domyślny czas trwania i domyślne powiadomienie.

Kalendarze zostają w Twoim workspace i obsługują CalDAV, więc przeglądarka, programy kalendarzowe i inne telefony pokazują to samo.

Potrzebujesz konta w workspace OpenBase.one, w którym zainstalowano Kalendarz.
```

**Keywords**

```
kalendarz,terminarz,wydarzenia,spotkania,zaproszenia,praca,firma,workspace,przypomnienia,caldav
```

### Norwegian

**Subtitle**

```
Kalenderne dine og teamets
```

**Promotional text**

```
Kalenderne fra alle OpenBase.one-arbeidsområdene dine på ett sted. Planlegg med gjester, se hvem som er ledige, og få et videomøte til hver avtale med gjester.
```

**Description**

```
Kalender er kalenderappen i OpenBase.one. Den viser kalenderne fra alle arbeidsområdene dine på ett sted, eller ett arbeidsområde om gangen.

Se dagen, uken eller måneden, eller en liste over det som kommer. Planlegg avtaler med sted, notater, gjentakelse, påminnelser og farge. Legg til gjester med e-post og se med en gang hvem som er opptatt; avtaler med gjester får et videomøte, og gjester utenfra får invitasjonen på e-post med en lenke for å bli med.

Svar på invitasjoner med Godta, Kanskje eller Avslå, bli med i videomøtet rett fra avtalen, og åpne stedet i Kart. Søket finner avtaler i alle kalenderne dine. I innstillingene velger du tidssone, første ukedag, standard varighet og standard varsel.

Kalenderne blir i arbeidsområdet ditt og bruker CalDAV, så nettet, kalenderprogrammer og andre telefoner viser det samme.

Du trenger en konto i et OpenBase.one-arbeidsområde der Kalender er installert.
```

**Keywords**

```
kalender,timeplan,avtaler,møter,invitasjoner,jobb,bedrift,arbeidsområde,påminnelser,caldav
```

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

- **Sign-in required:** yes, with the same demo account as Mail and Meet. **Calendar must be installed in its workspace** and the account needs some events this week, otherwise the reviewer sees an empty calendar.
- **Review notes:**

```
Calendar is the calendar app of OpenBase.one, a business workspace. People join a workspace that their company created on openbase.one or that an admin invited them to; the app creates no accounts and no workspaces, so there is no sign-up in the app, and accounts are closed by the workspace's admin.

To sign in: tap "Sign in with OpenBase.one". The OpenBase.one sign-in page opens; tap "Continue with email", tap "Sign in with a workspace password", then enter the demo email and password. The app returns signed in and shows this week.
```

## Screenshots

In `screenshots/<language>/<device>/`, taken from the app's demo (`--demo`) in the simulator: `iphone` is the iPhone 17 Pro Max (6.9", 1320 × 2868), `ipad` the iPad Pro 13-inch (2064 × 2752). App Store Connect takes these two sizes for every smaller iPhone and iPad. Only English (`en`) is taken; App Store Connect shows the primary language's screenshots for German, Polish and Norwegian too.
