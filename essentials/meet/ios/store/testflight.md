# Meet in TestFlight (`one.openbase.meet` in App Store Connect)

What App Store Connect needs before external testers can join through the public link. Fill in the app's TestFlight → Test Information **before** the first release run: `scripts/ios/release-external.py` submits the build for Apple's beta review, and Apple refuses the submission while the beta description is missing, leaving the build at "Ready to Submit".

Releasing: run the workflow "Essentials iOS" by hand with app `meet`. It builds, uploads, creates the external group "Testers" with a public link, sets "What to Test" in English and German and submits the build. Polish and Norwegian "What to Test" are pasted by hand on the build.

The iPhone app shares its bundle identifier with Meet's Mac program, as Mail and Calendar do.

Export compliance is answered in the build: `ITSAppUsesNonExemptEncryption` is `false` in `project.yml`.

## Test Information (every language)

| Field | Value |
|---|---|
| Feedback email | the address that should get tester feedback |
| Marketing URL | `https://openbase.one` |
| Privacy policy URL | en `https://openbase.one/en/privacy`, de `https://openbase.one/de/datenschutz`, pl `https://openbase.one/pl/polityka-prywatnosci`, no `https://openbase.one/nb/personvern` |

### Beta App Description, short

**English**

```
Meet is the video meeting app of OpenBase.one. It shows the meetings of all your workspaces in one place.

You need an account in an OpenBase.one workspace that has Meet installed.
```

**German**

```
Meet ist die Videomeeting-App von OpenBase.one. Sie zeigt die Meetings all deiner Workspaces an einem Ort.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Meet installiert ist.
```

**Polish**

```
Meet to aplikacja do spotkań wideo OpenBase.one. Pokazuje spotkania ze wszystkich Twoich przestrzeni roboczych w jednym miejscu.

Potrzebujesz konta w przestrzeni roboczej OpenBase.one, w której zainstalowano Meet.
```

**Norwegian**

```
Meet er videomøteappen i OpenBase.one. Den viser møtene fra alle arbeidsområdene dine på ett sted.

Du trenger en konto i et OpenBase.one-arbeidsområde der Meet er installert.
```

### Beta App Description, long

**English**

```
Meet is the video meeting app of OpenBase.one. It shows the meetings of all your workspaces in one place: the ones coming up, the ones live now and the ones you host.

Start a meeting now or create one for later, join with a code or a link, let people in who are waiting, and share a guest link with people who have no account. In the call you can mute, turn the camera off, raise your hand, react, chat and switch between loudspeaker and earpiece. The meetings stay in your workspace, so the web, desktop programs and other phones show the same.

You need an account in an OpenBase.one workspace that has Meet installed.
```

**German**

```
Meet ist die Videomeeting-App von OpenBase.one. Sie zeigt die Meetings all deiner Workspaces an einem Ort: die anstehenden, die gerade laufenden und die, die du leitest.

Starte ein Meeting sofort oder erstelle es für später, nimm mit Code oder Link teil, lass Wartende herein und teile einen Gastlink mit Leuten ohne Konto. Im Gespräch kannst du dich stummschalten, die Kamera ausschalten, die Hand heben, reagieren, chatten und zwischen Lautsprecher und Hörmuschel wechseln. Die Meetings bleiben in deinem Workspace, also zeigen Web, Desktop-Programme und andere Telefone dasselbe.

Du brauchst ein Konto in einem OpenBase.one-Workspace, in dem Meet installiert ist.
```

**Polish**

```
Meet to aplikacja do spotkań wideo OpenBase.one. Pokazuje spotkania ze wszystkich Twoich przestrzeni roboczych w jednym miejscu: nadchodzące, trwające teraz i te, które prowadzisz.

Rozpocznij spotkanie od razu albo utwórz je na później, dołącz za pomocą kodu lub linku, wpuszczaj oczekujących i udostępniaj link dla gości osobom bez konta. W trakcie rozmowy możesz się wyciszyć, wyłączyć kamerę, podnieść rękę, zareagować, pisać na czacie i przełączać między głośnikiem a słuchawką. Spotkania pozostają w Twojej przestrzeni roboczej, więc przeglądarka, programy na komputerze i inne telefony pokazują to samo.

Potrzebujesz konta w przestrzeni roboczej OpenBase.one, w której zainstalowano Meet.
```

**Norwegian**

```
Meet er videomøteappen i OpenBase.one. Den viser møtene fra alle arbeidsområdene dine på ett sted: de som kommer, de som pågår nå og de du er vert for.

Start et møte nå eller opprett det for senere, bli med med en kode eller en lenke, slipp inn dem som venter, og del en gjestelenke med folk uten konto. I samtalen kan du dempe deg, slå av kameraet, løfte hånden, reagere, chatte og bytte mellom høyttaler og øretelefon. Møtene blir liggende i arbeidsområdet ditt, så nettet, skrivebordsprogrammer og andre telefoner viser det samme.

Du trenger en konto i et OpenBase.one-arbeidsområde der Meet er installert.
```

## What to Test (first build)

The English and German texts go into the workflow's `whats_new` and `whats_new_de` inputs.

**English**

```
First test build of Meet for iPhone and iPad. Please try:

- Signing in, and switching workspaces if you have more than one
- New meeting: Start now, and Create for later
- Join with a code, and opening a meeting link
- In the call: Mute, Turn camera off, Raise hand, React, Chat, Loudspeaker and Earpiece
- Letting in someone who is waiting, when you host
- Share the meeting link, and Create a guest link
- Notifications when you are invited or someone wants to come in

Something broken or unclear? Take a screenshot in the app and send it with a few words, or tap Send Feedback in TestFlight.
```

**German**

```
Erster Testbuild von Meet für iPhone und iPad. Probier bitte:

- Anmelden und, wenn du mehrere hast, zwischen Workspaces wechseln
- Neues Meeting: Jetzt starten und Für später erstellen
- Mit Code teilnehmen und einen Meeting-Link öffnen
- Im Gespräch: Stummschalten, Kamera ausschalten, Hand heben, Reagieren, Chat, Lautsprecher und Hörmuschel
- Jemanden hereinlassen, der wartet, wenn du das Meeting leitest
- Meeting-Link teilen und Gastlink erstellen
- Mitteilungen, wenn du eingeladen wirst oder jemand herein möchte

Etwas kaputt oder unklar? Mach in der App einen Screenshot und schick ihn mit ein paar Worten, oder tipp in TestFlight auf „Feedback senden“.
```

**Polish**

```
Pierwsza wersja testowa Meet na iPhone'a i iPada. Wypróbuj:

- Logowanie i, jeśli masz kilka, przełączanie przestrzeni roboczych
- Nowe spotkanie: Rozpocznij teraz oraz Utwórz na później
- Dołącz za pomocą kodu i otwarcie linku do spotkania
- W trakcie rozmowy: Wycisz, Wyłącz kamerę, Podnieś rękę, Zareaguj, Czat, Głośnik i Słuchawka
- Wpuszczenie osoby, która czeka, gdy prowadzisz spotkanie
- Udostępnij link do spotkania oraz Utwórz link dla gości
- Powiadomienia, gdy ktoś Cię zaprasza albo chce wejść

Coś nie działa albo jest niejasne? Zrób zrzut ekranu w aplikacji i wyślij go z kilkoma słowami albo stuknij „Wyślij opinię” w TestFlight.
```

**Norwegian**

```
Første testversjon av Meet for iPhone og iPad. Prøv gjerne:

- Å logge inn, og å bytte arbeidsområde hvis du har flere
- Nytt møte: Start nå, og Opprett for senere
- Bli med med en kode, og å åpne en møtelenke
- I samtalen: Demp, Slå av kameraet, Løft hånden, Reager, Chat, Høyttaler og Øretelefon
- Å slippe inn noen som venter, når du er vert
- Del møtelenken, og Opprett gjestelenke
- Varsler når du blir invitert eller noen vil komme inn

Noe som ikke virker eller er uklart? Ta et skjermbilde i appen og send det med noen ord, eller trykk «Send tilbakemelding» i TestFlight.
```

## Beta App Review Information

Not localized; Apple reads English.

- **Contact:** name, phone and email of the person Apple may call.
- **Sign-in required:** yes, with the same demo account as Calendar and Mail. **Meet must be installed in its workspace** and the account needs a meeting coming up, otherwise the reviewer sees an empty list.
- **Review notes:**

```
Meet is the video meeting app of OpenBase.one, a business workspace. People join a workspace that their company created on openbase.one or that an admin invited them to; the app creates no accounts and no workspaces, so there is no sign-up in the app.

To sign in: tap "Sign in with OpenBase.one". The OpenBase.one sign-in page opens; tap "Continue with email", tap "Sign in with a workspace password", then enter the demo email and password. The app returns signed in. To try a call, tap "New meeting", then "Start now".

Sign in with Google and Microsoft on that page are for company accounts (Google Workspace, Microsoft Entra ID) of an existing workspace, which is why the app does not offer Sign in with Apple (guideline 4.8, business accounts).

The camera and microphone are used only in a call. Background audio keeps a running call audible when the person switches to another app. Notifications are used only for meeting invitations, people asking to be let in, and finished recordings.
```
