# Mail in the App Store (`one.openbase.mail` in App Store Connect)

What the App Store page of Mail for iPhone and iPad needs before its first version goes to App Review. The build comes from TestFlight: run the workflow "Essentials iOS" by hand with app `mail`, then pick that build on the version page in App Store Connect. Nothing submits the App Store version yet; it is done by hand: fill in what follows, **Add for Review**, **Submit**.

Store languages: English (U.S.), German, Polish and Norwegian, the languages of the app.

## App Information

| Field | Value |
|---|---|
| Name | `Mail - OpenBase` in every language, as the app record in App Store Connect is named. The name under the icon (`CFBundleDisplayName` in `project.yml`) is the same. Apple refuses a build whose name under the icon is that of one of its own apps (ITMS-90129), so a plain "Mail" is not possible. |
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

Every question about violence, sexual content, profanity, drugs, gambling, horror and medical information: **None**. Unrestricted web access: **No** (mail opens links in the browser, the app has none). User-generated content and messaging: **Yes**, mail between people of a company workspace and those they write to. Advertising: **No**.

## Texts

Limits: name and subtitle 30 characters, promotional text 170, keywords 100 bytes (commas, no spaces), description 4000.

### English (U.S.)

**Subtitle**

```
Mail of all your workspaces
```

**Promotional text**

```
One inbox for the mailboxes of all your OpenBase.one workspaces, your own and the shared ones. Bookings in confirmations show up as a card above the mail.
```

**Description**

```
Mail is the mail app of OpenBase.one. It brings the mail of all your workspaces into one place: your own mailbox and the shared mailboxes you belong to, in one inbox or one by one.

Read conversations beside the list on iPad, or across the full width. Reply, forward, flag, archive, move, mark as read or unread, and report spam. Write mail with photos and files, add your signature, and take a mail back for a few seconds after you sent it.

Invitations show who invited you; answer with Accept, Maybe or Decline right in the mail. Flights, trains, hotels, rental cars, tables and tickets from confirmations show as a card above the mail, and go into your calendar with one tap.

Images from outside are not loaded until you ask, to protect your privacy. Attachments save to your files in the workspace.

Your mail stays in your workspace's own mailboxes, so the web, desktop mail programs and other phones see the same.

You need an account in an OpenBase.one workspace that has Mail installed.
```

**Keywords**

```
email,inbox,shared mailbox,work,business,workspace,calendar,invitation,booking,signature
```

### German

**Subtitle**

```
Mails all deiner Workspaces
```

**Promotional text**

```
Ein Posteingang für die Postfächer all deiner OpenBase.one-Workspaces, deine eigenen und die geteilten. Buchungen aus Bestätigungen stehen als Karte über der Mail.
```

**Description**

```
Mail ist die Mail-App von OpenBase.one. Sie bringt die Mails all deiner Workspaces an einen Ort: dein eigenes Postfach und die geteilten Postfächer, zu denen du gehörst, in einem Posteingang oder einzeln.

Lies Unterhaltungen auf dem iPad neben der Liste oder über die ganze Breite. Antworte, leite weiter, markiere, archiviere, verschiebe, markiere als gelesen oder ungelesen und melde Spam. Schreibe Mails mit Fotos und Dateien, füge deine Signatur an und hol eine Mail nach dem Senden noch ein paar Sekunden zurück.

Einladungen zeigen, wer dich eingeladen hat; antworte mit Zusagen, Vielleicht oder Absagen direkt in der Mail. Flüge, Züge, Hotels, Mietwagen, Tische und Tickets aus Bestätigungen stehen als Karte über der Mail und kommen mit einem Tippen in deinen Kalender.

Bilder von außen werden erst geladen, wenn du es willst, zum Schutz deiner Privatsphäre. Anhänge sicherst du in deinen Dateien im Workspace.

Deine Mails bleiben in den Postfächern deines Workspace, also sehen Web, Mailprogramme und andere Telefone dasselbe.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Mail installiert ist.
```

**Keywords**

```
E-Mail,Posteingang,geteiltes Postfach,Arbeit,Büro,Workspace,Kalender,Einladung,Buchung,Signatur
```

### Polish

**Subtitle**

```
Poczta ze wszystkich workspace
```

**Promotional text**

```
Jedna skrzynka odbiorcza dla skrzynek ze wszystkich Twoich workspace OpenBase.one, własnych i współdzielonych. Rezerwacje z potwierdzeń widać jako kartę nad wiadomością.
```

**Description**

```
Mail to aplikacja pocztowa OpenBase.one. Zbiera pocztę ze wszystkich Twoich workspace w jednym miejscu: Twoją skrzynkę i skrzynki współdzielone, do których należysz, w jednej skrzynce odbiorczej albo osobno.

Czytaj rozmowy obok listy na iPadzie albo na całą szerokość. Odpowiadaj, przekazuj dalej, oznaczaj flagą, archiwizuj, przenoś, oznaczaj jako przeczytane lub nieprzeczytane i zgłaszaj spam. Pisz wiadomości ze zdjęciami i plikami, dodawaj podpis i cofnij wysłaną wiadomość jeszcze przez kilka sekund.

Zaproszenia pokazują, kto Cię zaprosił; odpowiedz Akceptuj, Może lub Odrzuć prosto w wiadomości. Loty, pociągi, hotele, wynajem samochodów, stoliki i bilety z potwierdzeń widać jako kartę nad wiadomością, a jednym stuknięciem trafiają do kalendarza.

Obrazy z zewnątrz ładują się dopiero na Twoją prośbę, dla ochrony prywatności. Załączniki zapiszesz w swoich plikach w workspace.

Poczta zostaje w skrzynkach Twojego workspace, więc przeglądarka, programy pocztowe i inne telefony widzą to samo.

Potrzebujesz konta w workspace OpenBase.one, w którym zainstalowano Mail.
```

**Keywords**

```
poczta,e-mail,skrzynka,współdzielona,praca,firma,workspace,kalendarz,zaproszenie,rezerwacja
```

### Norwegian

**Subtitle**

```
E-post fra alle arbeidsområder
```

**Promotional text**

```
Én innboks for postkassene i alle OpenBase.one-arbeidsområdene dine, dine egne og de delte. Bestillinger i bekreftelser vises som et kort over e-posten.
```

**Description**

```
Mail er e-postappen i OpenBase.one. Den samler e-posten fra alle arbeidsområdene dine på ett sted: din egen postkasse og de delte postkassene du er med i, i én innboks eller hver for seg.

Les samtaler ved siden av listen på iPad, eller over hele bredden. Svar, videresend, flagg, arkiver, flytt, merk som lest eller ulest, og rapporter søppelpost. Skriv e-post med bilder og filer, legg til signaturen din, og hent tilbake en e-post noen sekunder etter at du sendte den.

Invitasjoner viser hvem som inviterte deg; svar Godta, Kanskje eller Avslå rett i e-posten. Flyreiser, tog, hoteller, leiebiler, bord og billetter fra bekreftelser vises som et kort over e-posten, og havner i kalenderen med ett trykk.

Bilder utenfra lastes ikke før du ber om det, for å verne personvernet ditt. Vedlegg lagrer du i filene dine i arbeidsområdet.

E-posten blir i arbeidsområdets egne postkasser, så nettet, e-postprogrammer og andre telefoner ser det samme.

Du trenger en konto i et OpenBase.one-arbeidsområde der Mail er installert.
```

**Keywords**

```
e-post,innboks,delt postkasse,jobb,bedrift,arbeidsområde,kalender,invitasjon,bestilling,signatur
```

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

- **Sign-in required:** yes, with the same demo account as Calendar and Meet. **Mail must be installed in its workspace** and the mailbox needs some mail, otherwise the reviewer sees an empty inbox.
- **Review notes:**

```
Mail is the mail app of OpenBase.one, a business workspace. People join a workspace that their company created on openbase.one or that an admin invited them to; the app creates no accounts and no workspaces, so there is no sign-up in the app, and accounts are closed by the workspace's admin.

To sign in: tap "Sign in with OpenBase.one". The OpenBase.one sign-in page opens; tap "Continue with email", tap "Sign in with a workspace password", then enter the demo email and password. The app returns signed in and shows the inbox.
```

## Screenshots

In `screenshots/<language>/<device>/`, taken from the app's demo (`--demo`) in the simulator: `iphone` is the iPhone 17 Pro Max (6.9", 1320 × 2868), `ipad` the iPad Pro 13-inch (2064 × 2752). App Store Connect takes these two sizes for every smaller iPhone and iPad. Only English (`en`) is taken; App Store Connect shows the primary language's screenshots for German, Polish and Norwegian too.
