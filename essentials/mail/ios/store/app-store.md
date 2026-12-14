# Mail in the App Store (`one.openbase.mail` in App Store Connect)

What the App Store page of Mail for iPhone and iPad needs before its first version goes to App Review. The build comes from TestFlight: run the workflow "Essentials iOS" by hand with app `mail`, then pick that build on the version page in App Store Connect. Nothing submits the App Store version yet; it is done by hand: fill in what follows, **Add for Review**, **Submit**.

Store languages: English (U.S.), German, Polish and Norwegian, the languages of the app.

## Submitting, step by step

1. **Once for the account:** the trader status under "EU Digital Services Act".
2. **The build:** run "Essentials iOS" with app `mail` and wait until the build is in TestFlight.
3. **App Information**, **Pricing and Availability** and **App Privacy**, as below.
4. **The version page (1.0)**, in each of the four languages: texts and URLs. Once: screenshots, the build, copyright, release option and App Review Information.
5. **Add for Review**, then **Submit**. Review usually takes one to three days; the answer comes by mail and in App Store Connect.

## App Information

| Field | Value |
|---|---|
| Name | `Mail - OpenBase` in English, Polish and Norwegian, as the app record in App Store Connect is named; `Mail - OpenBase.one` in German, where Apple reports `Mail - OpenBase` as already used. The name under the icon (`CFBundleDisplayName` in `project.yml`) is the same. Apple refuses a build whose name under the icon is that of one of its own apps (ITMS-90129), so a plain "Mail" is not possible. |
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
| Apple Silicon Mac and Apple Vision Pro | Off: the Mac has its own Mail app, and the iPad app is not tested there. |

## EU Digital Services Act

App Store Connect → Business → **Trader status**: The Nexus Collective GmbH is a **trader**. Without this, App Store Connect does not offer the app in the EU. Apple shows these details on the App Store page in the EU, and checks the phone number and email with a code.

| Field | Value |
|---|---|
| Name | The Nexus Collective GmbH |
| Address | Poststraße 14-16, 20354 Hamburg, Germany |
| Email | `hello@openbase.one` |
| Phone | **To decide:** a company number that may appear publicly on the App Store. The imprint has none. |

This is set once for the account and covers every app.

## URLs (per language)

| Field | en | de | pl | no |
|---|---|---|---|---|
| Support URL | `https://openbase.one/en/imprint` | `https://openbase.one/de/impressum` | `https://openbase.one/pl/informacje-prawne` | `https://openbase.one/nb/impressum` |
| Marketing URL | `https://openbase.one/en` | `https://openbase.one/de` | `https://openbase.one/pl` | `https://openbase.one/nb` |
| Privacy policy URL | `https://openbase.one/en/privacy` | `https://openbase.one/de/datenschutz` | `https://openbase.one/pl/polityka-prywatnosci` | `https://openbase.one/nb/personvern` |

The support URL must lead to a way to reach a person; the imprint has the contact. A support page of its own is better once the site has one.

## Age rating

Every question about violence, sexual content, profanity, drugs, alcohol, gambling, horror, mature themes and medical or wellness information: **None**. Unrestricted web access: **No** (mail opens links in the browser, the app has none). Messaging and chat: **Yes**, mail between people of a company workspace and those they write to. User-generated content: **No**: Apple means content shared widely with many people, and mail goes only to the people it is written to. Advertising: **No**. Parental controls and age assurance: **No**. App Store Connect calculates the rating from these answers.

## Texts

Limits: name 30 characters, promotional text 170, keywords 100 bytes (commas, no spaces), description 4000.

### English (U.S.)

**Promotional text**

```
One inbox for the mailboxes of all your OpenBase.one workspaces, your own and the shared ones. Bookings in confirmations show up as a card above the mail.
```

**Description**

```
Mail is the mail app of OpenBase.one. Read and write the mail of all your workspaces in one place: your own mailbox and the shared ones you belong to.

Reply, forward, star, archive and move mail. Attach photos and files, add your signature, and undo a send for a few seconds.

Answer invitations with Accept, Maybe or Decline right in the mail. Flights, trains, hotels, rental cars, tables and tickets show as a card and go into your calendar with one tap.

Images from outside load only when you ask.

You need an account in an OpenBase.one workspace with Mail installed.
```

**Keywords**

```
email,inbox,shared mailbox,work,business,workspace,calendar,invitation,booking,signature
```

### German

**Promotional text**

```
Ein Posteingang für die Postfächer all deiner OpenBase.one-Workspaces, deine eigenen und die geteilten. Buchungen aus Bestätigungen stehen als Karte über der Mail.
```

**Description**

```
Mail ist die Mail-App von OpenBase.one. Lies und schreibe die Mails all deiner Workspaces an einem Ort: dein eigenes Postfach und die geteilten, zu denen du gehörst.

Antworte, leite weiter, markiere, archiviere und verschiebe Mails. Hänge Fotos und Dateien an, füge deine Signatur hinzu und hol eine gesendete Mail ein paar Sekunden lang zurück.

Beantworte Einladungen mit Zusagen, Vielleicht oder Absagen direkt in der Mail. Flüge, Züge, Hotels, Mietwagen, Tische und Tickets erscheinen als Karte und kommen mit einem Tippen in deinen Kalender.

Bilder von außen werden nur geladen, wenn du es willst.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Mail installiert ist.
```

**Keywords**

```
E-Mail,Posteingang,geteiltes Postfach,Arbeit,Büro,Workspace,Kalender,Einladung,Buchung,Signatur
```

### Polish

**Promotional text**

```
Jedna skrzynka odbiorcza dla skrzynek ze wszystkich Twoich workspace OpenBase.one, własnych i współdzielonych. Rezerwacje z potwierdzeń widać jako kartę nad wiadomością.
```

**Description**

```
Mail to aplikacja pocztowa OpenBase.one. Czytaj i pisz pocztę ze wszystkich swoich workspace w jednym miejscu: swoją skrzynkę i skrzynki współdzielone, do których należysz.

Odpowiadaj, przekazuj dalej, oznaczaj gwiazdką, archiwizuj i przenoś wiadomości. Dodawaj zdjęcia, pliki i podpis, a wysłaną wiadomość cofnij jeszcze przez kilka sekund.

Odpowiadaj na zaproszenia przyciskami Akceptuj, Może lub Odrzuć prosto w wiadomości. Loty, pociągi, hotele, wynajem samochodów, stoliki i bilety widać jako kartę, a jednym stuknięciem trafiają do kalendarza.

Obrazy z zewnątrz ładują się tylko na Twoją prośbę.

Potrzebujesz konta w workspace OpenBase.one, w którym zainstalowano Mail.
```

**Keywords**

```
poczta,e-mail,skrzynka,współdzielona,praca,firma,workspace,kalendarz,zaproszenie,rezerwacja
```

### Norwegian

**Promotional text**

```
Én innboks for postkassene i alle OpenBase.one-arbeidsområdene dine, dine egne og de delte. Bestillinger i bekreftelser vises som et kort over e-posten.
```

**Description**

```
Mail er e-postappen i OpenBase.one. Les og skriv e-post fra alle arbeidsområdene dine på ett sted: din egen postkasse og de delte du er med i.

Svar, videresend, stjernemerk, arkiver og flytt e-post. Legg ved bilder og filer, legg til signaturen din, og hent tilbake en sendt e-post i noen sekunder.

Svar på invitasjoner med Godta, Kanskje eller Avslå rett i e-posten. Flyreiser, tog, hoteller, leiebiler, bord og billetter vises som et kort og havner i kalenderen med ett trykk.

Bilder utenfra lastes bare når du ber om det.

Du trenger en konto i et OpenBase.one-arbeidsområde der Mail er installert.
```

**Keywords**

```
e-post,innboks,delt postkasse,jobb,bedrift,arbeidsområde,kalender,invitasjon,bestilling,signatur
```

## Version 1.0

| Field | Value |
|---|---|
| Build | The newest TestFlight build of version 1.0 with the name `Mail - OpenBase` under the icon (built after #2000). |
| Copyright | `2026 The Nexus Collective GmbH` |
| Release | **Manually release this version**, so it goes out when the web and the workspace are ready. |
| Phased release | Off: the first version has no existing users to protect. |
| What's New | Not shown for a first version. |
| Export compliance | Not asked: `ITSAppUsesNonExemptEncryption` is `false` in `project.yml`. The app uses only Apple's HTTPS. |
| Accessibility (nutrition labels) | Optional, leave empty for now. |

## App Privacy

The answers in App Store Connect → App Privacy, the same as `OpenMail/PrivacyInfo.xcprivacy`. Data is collected: the app sends it to OpenBase.one, which keeps it in the workspace.

| Data type | Linked to the person | Tracking | Purpose |
|---|---|---|---|
| Contact info: Name | yes | no | App functionality |
| Contact info: Email address | yes | no | App functionality |
| Identifiers: User ID | yes | no | App functionality |
| User content: Emails or text messages | yes | no | App functionality |
| User content: Photos or videos | yes | no | App functionality |
| User content: Other user content (attachments, signature) | yes | no | App functionality |

No tracking, no advertising, no analytics, no crash reports leave the device.

## App Review Information

Not localized; Apple reads English.

- **Contact:** first name, last name, phone and email of the person Apple calls about the review. Entered in App Store Connect only, never here.
- **Sign-in required:** yes, with the same demo account as Calendar and Meet. **Mail must be installed in its workspace**, and the mailbox needs some mail, among it a meeting invitation and a booking confirmation (a flight or hotel), otherwise the reviewer sees an empty inbox and no booking card. Leave the demo account's answer to "Recognise bookings with AI?" open, so the reviewer sees the question. Its email and password go into App Store Connect only, never into the repository. Before submitting, also check that **password sign-in is on** for the workspace (admins can switch it off), that the demo password works on openbase.one, and that the account can **send mail**, because the reviewer will try to write one.
- **Review notes:** the answers to App Review's questions for a new app (guideline 2.1, "Information Needed"), numbered as Apple asks them. Apple asks for them in the reply in App Store Connect and in this field, for every later submission. The field takes at most 4000 characters.

```
1. SCREEN RECORDING
Attached to our reply, recorded on an iPhone.
- Registration and account deletion: none in the app. A company's admin adds and removes people in its OpenBase.one workspace (Admin > Team). Signing in with an address that has no workspace shows "You are not in a workspace yet".
- User-generated content: the person's own work mail. "Report spam" moves a mail to Spam, and admins block senders in Admin > Mail > Spam.
- Paid content: none.

2. PURPOSE AND AUDIENCE
An email app for people who work in an OpenBase.one workspace, a business platform companies sign up for on openbase.one. It shows their own and shared mailboxes in one inbox and puts invitations and bookings into their calendar.

3. SETUP
Tap "Sign in with OpenBase.one", then "Continue with email", then "Sign in with a workspace password", and use the demo account from Sign-In Information. Google and Microsoft sign-in are for existing work accounts, so Sign in with Apple is not offered (guideline 4.8).

4. EXTERNAL SERVICES
- OpenBase.one, our platform on DigitalOcean: accounts, mailboxes, calendars.
- Amazon SES: sending and receiving email.
- Apple Push Notification service: new-mail notifications.
- Cloudflare Turnstile: bot protection on the sign-in page.
- AI, only after consent: the app first asks "Recognise bookings with AI?". Only after "Turn on" is opened mail sent to Anthropic's Claude through OpenRouter to find bookings. It can be turned off in Settings.
No ads, analytics or tracking.

5. REGIONS
The same in every region where it is offered (all but China mainland).

6. REGULATED INDUSTRY
Not applicable.

7. IN-APP PURCHASE
None. The app is free.
```

The recording is made by hand on an iPhone with the TestFlight build and the demo account, starting at launch.

### Review risks

- **Account deletion (guideline 5.1.1(v)).** Answered in the review notes (point 1): since #2016 a sign-in from the app only reaches workspaces that already exist; an address without one gets "You are not in a workspace yet" instead of a new workspace.
- **Sign in with Apple (guideline 4.8).** The sign-in page offers Google and Microsoft, which sign in with an existing work account; Apple allows that for business apps without Sign in with Apple. The review notes say so (point 3); if App Review insists, the app needs Sign in with Apple on the sign-in page.

## Screenshots

In `screenshots/<language>/<device>/`, taken from the app's demo (`--demo`) in the simulator: `iphone` is the iPhone 17 Pro Max (6.9", 1320 × 2868), `ipad` the iPad Pro 13-inch (2064 × 2752). The required iPhone slot in App Store Connect is the 6.1"/6.3" display (1206 × 2622), and it scales only down, so upload copies made with `sips -z 2622 1206 <file> --out <copy>` (the aspect ratio is the same); the 13" iPad slot takes the iPad files as they are. App Store Connect uses these for every other iPhone and iPad size. Only English (`en`) is taken; App Store Connect shows the primary language's screenshots for German, Polish and Norwegian too.
