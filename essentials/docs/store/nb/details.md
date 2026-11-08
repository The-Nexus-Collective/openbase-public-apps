## Word-dokumenter der de ligger

OpenDocs åpner hver .docx i disken din i et fullverdig tekstbehandlingsprogram, rett i nettleseren. Ingenting konverteres eller importeres: filen forblir et Word-dokument, og kolleger som bruker Microsoft Word, jobber videre med den samme filen.

## Dette gjør OpenDocs

- **Ekte tekstbehandling:** stiler, skrifter, overskrifter, lister, tabeller, bilder, topp- og bunntekst, sideoppsett.
- **Sporede endringer og kommentarer:** gå gjennom endringer som i Word, og godta eller avvis dem én og én eller alle samtidig.
- **Versjoner:** hver lagring blir en ny versjon av filen i disken, og tidligere versjoner blir værende.
- **Samarbeid:** flere personer redigerer det samme dokumentet samtidig.
- **Deling i disken:** disken bestemmer hvem som leser og hvem som redigerer; OpenDocs legger ikke til egne tillatelser.
- **Assistenten:** leser dokumenter, lager utkast til nye fra notatene dine og foreslår endringer som sporede endringer du godtar eller avviser.
- **Nytt og åpne:** lag dokumenter i en hvilken som helst mappe i disken, eller åpne en .docx fra disken eller datamaskinen.

## Åpen kildekode

OpenDocs er bygget på **[BetterOffice](https://betteroffice.dev)**, en kontorpakke med åpen kildekode for nettet fra The OpenOOXML Project. Redigeringsprogrammet, Word-filmotoren, oversettelsene og de medfølgende skriftene kommer fra BetterOffice og brukes uendret under Apache License 2.0. BetterOffice er et uavhengig prosjekt; at det nevnes, betyr ikke at det anbefaler OpenDocs.

| Komponent | Brukes til | Lisens | Opphavsrett |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/docx`, `docx-react`, `docx-i18n`, `fonts` | Redigering, Word-filmotor, oversettelser, skriftlaster | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 skriftfamilier: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 og flere | Skrifter med samme mål som Office-skriftene | SIL Open Font License 1.1 | De respektive skriftprosjektene |
| Ikoner fra [Lucide](https://github.com/lucide-icons/lucide) og [Feather](https://github.com/feathericons/feather) | Ikoner i gjennomgangspanelet | ISC, MIT | Lucide Icons and Contributors; Cole Bemis |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Brukergrensesnitt | MIT | Meta Platforms, Inc. and affiliates |
| [Radix UI](https://github.com/radix-ui/primitives) (25 pakker) | Menyer og valglister | MIT | WorkOS |
| 27 andre pakker, f.eks. Floating UI, Sonner, Remote DOM | Plassering, varsler, app-kjøretiden | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD | Forfatterne deres |

Alle 79 komponentene, hver med full lisenstekst, finner du i appen under **Åpen kildekode-lisenser** (lenket nederst på startsiden) og i `THIRD-PARTY-NOTICES.md` i appens kildekode.
