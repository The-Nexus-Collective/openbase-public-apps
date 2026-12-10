# Meet in the App Store (`one.openbase.meet` in App Store Connect)

What the App Store page of Meet for iPhone and iPad needs before its first version goes to App Review. The build comes from TestFlight (see `testflight.md`): run the workflow "Essentials iOS" by hand with app `meet`, then pick that build on the version page in App Store Connect. Nothing submits the App Store version yet; it is done by hand: fill in what follows, **Add for Review**, **Submit**.

Store languages: English (U.S.), German, Polish and Norwegian, the languages of the app.

## Submitting, step by step

1. **Once for the account:** the trader status under "EU Digital Services Act" (see the Mail store page; it covers every app).
2. **The build:** run "Essentials iOS" with app `meet` and wait until the build is in TestFlight.
3. **App Information**, **Pricing and Availability** and **App Privacy**, as below.
4. **The version page (1.0)**, in each of the four languages: texts and URLs. Once: screenshots, the build, copyright, release option and App Review Information.
5. **Add for Review**, then **Submit**. Review usually takes one to three days; the answer comes by mail and in App Store Connect.

## App Information

| Field | Value |
|---|---|
| Name | `Meet - OpenBase` in English, Polish and Norwegian, as the app record in App Store Connect is named; `Meet - OpenBase.one` in German, where Apple reports `Meet - OpenBase` as already used. The name under the icon (`CFBundleDisplayName` in `project.yml`) is the same. |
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
| Apple Silicon Mac and Apple Vision Pro | Off: the iPad app is not tested there. |

## URLs (per language)

| Field | en | de | pl | no |
|---|---|---|---|---|
| Support URL | `https://openbase.one/en/imprint` | `https://openbase.one/de/impressum` | `https://openbase.one/pl/informacje-prawne` | `https://openbase.one/nb/impressum` |
| Marketing URL | `https://openbase.one/en` | `https://openbase.one/de` | `https://openbase.one/pl` | `https://openbase.one/nb` |
| Privacy policy URL | `https://openbase.one/en/privacy` | `https://openbase.one/de/datenschutz` | `https://openbase.one/pl/polityka-prywatnosci` | `https://openbase.one/nb/personvern` |

The support URL must lead to a way to reach a person; the imprint has the contact. A support page of its own is better once the site has one.

## Age rating

Every question about violence, sexual content, profanity, drugs, alcohol, gambling, horror, mature themes and medical or wellness information: **None**. Unrestricted web access: **No**. Messaging and chat: **Yes**, chat, audio and video between the people in a meeting of a company workspace. User-generated content: **No**: Apple means content shared widely with many people, and a meeting reaches only the people in it. Advertising: **No**. Parental controls and age assurance: **No**. App Store Connect calculates 4+ from these answers.

## Texts

Limits: name 30 characters, promotional text 170, keywords 100 bytes (commas, no spaces), description 4000.

### English (U.S.)

**Promotional text**

```
The meetings of all your OpenBase.one workspaces in one place. Start one now, join with a code or a link, and let guests without an account in.
```

**Description**

```
Meet is the video meeting app of OpenBase.one. See the meetings of all your workspaces in one place: coming up, live now and the ones you host.

Start a meeting now or plan one for later, and join with a code or a link. Let in people who are waiting, and share a guest link with people who have no account.

In a call, mute, turn the camera off, raise your hand, react and chat. Hosts can record a meeting, and everyone in it sees that it is recorded.

Audio, video and recordings run on OpenBase.one's own servers in the EU.

You need an account in an OpenBase.one workspace with Meet installed.
```

**Keywords**

```
video call,video conference,meeting,call,conference,webinar,work,business,workspace,guest link
```

### German

**Promotional text**

```
Die Meetings all deiner OpenBase.one-Workspaces an einem Ort. Starte sofort eines, nimm mit Code oder Link teil und lass Gäste ohne Konto herein.
```

**Description**

```
Meet ist die Videomeeting-App von OpenBase.one. Sieh die Meetings all deiner Workspaces an einem Ort: anstehende, laufende und die, die du leitest.

Starte ein Meeting sofort oder plane es für später, und nimm mit Code oder Link teil. Lass Wartende herein und teile einen Gastlink mit Leuten ohne Konto.

Im Gespräch kannst du dich stummschalten, die Kamera ausschalten, die Hand heben, reagieren und chatten. Gastgeber können ein Meeting aufnehmen; alle darin sehen, dass aufgenommen wird.

Audio, Video und Aufnahmen laufen auf den eigenen Servern von OpenBase.one in der EU.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Meet installiert ist.
```

**Keywords**

```
Videoanruf,Videokonferenz,Meeting,Anruf,Konferenz,Webinar,Arbeit,Büro,Workspace,Gastlink
```

### Polish

**Promotional text**

```
Spotkania ze wszystkich Twoich workspace OpenBase.one w jednym miejscu. Rozpocznij od razu, dołącz kodem lub linkiem i wpuszczaj gości bez konta.
```

**Description**

```
Meet to aplikacja do spotkań wideo OpenBase.one. Przeglądaj spotkania ze wszystkich swoich workspace w jednym miejscu: nadchodzące, trwające i te, które prowadzisz.

Rozpocznij spotkanie od razu albo zaplanuj je na później i dołączaj kodem lub linkiem. Wpuszczaj oczekujących i udostępniaj link dla gości osobom bez konta.

W rozmowie możesz się wyciszyć, wyłączyć kamerę, podnieść rękę, reagować i pisać na czacie. Gospodarze mogą nagrywać spotkanie; wszyscy uczestnicy widzą, że jest nagrywane.

Dźwięk, obraz i nagrania działają na własnych serwerach OpenBase.one w UE.

Potrzebujesz konta w workspace OpenBase.one, w którym zainstalowano Meet.
```

**Keywords**

```
wideorozmowa,wideokonferencja,spotkanie,rozmowa,konferencja,webinar,praca,firma,workspace,gość
```

### Norwegian

**Promotional text**

```
Møtene fra alle OpenBase.one-arbeidsområdene dine på ett sted. Start et nå, bli med med kode eller lenke, og slipp inn gjester uten konto.
```

**Description**

```
Meet er videomøteappen i OpenBase.one. Se møtene fra alle arbeidsområdene dine på ett sted: de som kommer, de som pågår og de du er vert for.

Start et møte nå eller planlegg det for senere, og bli med med kode eller lenke. Slipp inn dem som venter, og del en gjestelenke med folk uten konto.

I samtalen kan du dempe deg, slå av kameraet, løfte hånden, reagere og chatte. Verter kan ta opp et møte; alle i møtet ser at det tas opp.

Lyd, video og opptak kjører på egne servere hos OpenBase.one i EU.

Du trenger en konto i et OpenBase.one-arbeidsområde der Meet er installert.
```

**Keywords**

```
videosamtale,videokonferanse,møte,samtale,konferanse,webinar,jobb,bedrift,arbeidsområde,gjest
```

## Version 1.0

| Field | Value |
|---|---|
| Build | The newest TestFlight build of version 1.0 with the name `Meet - OpenBase` under the icon (built after #2000). |
| Copyright | `2026 The Nexus Collective GmbH` |
| Release | **Manually release this version**, so it goes out when the web and the workspace are ready. |
| Phased release | Off: the first version has no existing users to protect. |
| What's New | Not shown for a first version. |
| Export compliance | Not asked: `ITSAppUsesNonExemptEncryption` is `false` in `project.yml`. The app uses only Apple's HTTPS and WebRTC media encryption, which Apple counts as exempt. |
| Accessibility (nutrition labels) | Optional, leave empty for now. |

## App Privacy

The answers in App Store Connect → App Privacy, the same as `OpenMeet/PrivacyInfo.xcprivacy`. Data is collected: the app sends it to OpenBase.one, which keeps it in the workspace. Audio and video of a call only pass through while it runs; they count as collected because a host can record them, with a transcript.

| Data type | Linked to the person | Tracking | Purpose |
|---|---|---|---|
| Contact info: Name | yes | no | App functionality |
| Contact info: Email address | yes | no | App functionality |
| Identifiers: User ID | yes | no | App functionality |
| User content: Emails or text messages (meeting chat) | yes | no | App functionality |
| User content: Photos or videos (recordings) | yes | no | App functionality |
| User content: Audio data (recordings) | yes | no | App functionality |
| User content: Other user content (transcripts) | yes | no | App functionality |

No tracking, no advertising, no analytics, no crash reports leave the device.

## App Review Information

Not localized; Apple reads English.

- **Contact:** first name, last name, phone and email of the person Apple calls about the review. Entered in App Store Connect only, never here.
- **Sign-in required:** yes, with the same demo account as Calendar and Mail. Its email and password go into App Store Connect only, never into the repository. Before submitting, check in that workspace:
  - **Meet is installed**, and the account has a meeting coming up. Starting a meeting must work, because the reviewer will try a call.
  - **Password sign-in is on** for the workspace (admins can switch it off) and the demo password works on openbase.one.
- **Review notes:**

```
Meet is the video meeting app of OpenBase.one, a business workspace. A company's workspace admin creates the accounts; the app cannot create accounts or workspaces, so there is nothing to delete in the app (guideline 5.1.1(v)). Signing in with an address that has no workspace shows "You are not in a workspace yet".

To sign in: tap "Sign in with OpenBase.one", then "Continue with email", then "Sign in with a workspace password", and enter the demo email and password. To try a call, tap "New meeting", then "Start now".

The Google and Microsoft buttons sign in with an existing work account, so there is no Sign in with Apple (guideline 4.8, business apps).

The camera and microphone are used only in a call. Background audio keeps a running call audible in another app. Notifications are only for meeting invitations, people waiting to be let in, and finished recordings.
```

### Review risks

- **Account deletion (guideline 5.1.1(v)).** Answered in the review notes: since #2016 a sign-in from the app only reaches workspaces that already exist; an address without one gets "You are not in a workspace yet" instead of a new workspace. **Submit only after #2016 is deployed.**
- **Sign in with Apple (guideline 4.8).** Answered in the review notes above. If App Review insists, the app needs Sign in with Apple on the sign-in page.

## Screenshots

In `screenshots/<language>/<device>/`, taken from the app's demo (`--demo`) in the simulator: `iphone` is the iPhone 17 Pro Max (6.9", 1320 × 2868), `ipad` the iPad Pro 13-inch (2064 × 2752). The required iPhone slot in App Store Connect is the 6.1"/6.3" display (1206 × 2622), and it scales only down, so upload copies made with `sips -z 2622 1206 <file> --out <copy>` (the aspect ratio is the same); the 13" iPad slot takes the iPad files as they are. App Store Connect uses these for every other iPhone and iPad size. Only English (`en`) is taken; App Store Connect shows the primary language's screenshots for German, Polish and Norwegian too.
