## PowerPoint-presentasjoner der de ligger

OpenSlides åpner hver .pptx i disken din i et fullverdig lysbilderedigeringsprogram, rett i nettleseren. Ingenting konverteres eller importeres: filen forblir en PowerPoint-presentasjon, og kolleger som bruker Microsoft PowerPoint, jobber videre med den samme filen.

## Dette gjør OpenSlides

- **Ekte lysbilderedigering:** oppsett, tekst, figurer, bilder, tabeller og bakgrunner, med miniatyrbilder for å legge til og slette lysbilder.
- **Foredragsnotater og presentasjon:** skriv notater til hvert lysbilde og presenter i fullskjerm rett fra nettleseren.
- **Versjoner:** hver lagring blir en ny versjon av filen i disken, og tidligere versjoner blir værende.
- **Samarbeid:** flere personer redigerer den samme presentasjonen samtidig.
- **Deling i disken:** disken bestemmer hvem som leser og hvem som redigerer; OpenSlides legger ikke til egne tillatelser.
- **Assistenten:** leser presentasjoner, lager nye fra en disposisjon, oppdaterer tekst og skriver foredragsnotater.
- **Nytt og åpne:** lag presentasjoner i en hvilken som helst mappe i disken, eller åpne en .pptx fra disken eller datamaskinen.

## Åpen kildekode

OpenSlides er bygget på **[BetterOffice](https://betteroffice.dev)**, en kontorpakke med åpen kildekode for nettet fra The OpenOOXML Project. Lysbilderedigeringen, PowerPoint-filmotoren, oversettelsene og de medfølgende skriftene kommer fra BetterOffice og brukes uendret under Apache License 2.0. BetterOffice er et uavhengig prosjekt; at det nevnes, betyr ikke at det anbefaler OpenSlides.

| Komponent | Brukes til | Lisens | Opphavsrett |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/pptx`, `pptx-react`, `pptx-i18n`, `fonts` | Lysbilderedigering, PowerPoint-filmotor, oversettelser, skriftlaster | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 skriftfamilier: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 og flere | Skrifter med samme mål som Office-skriftene | SIL Open Font License 1.1 | De respektive skriftprosjektene |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Brukergrensesnitt | MIT | Meta Platforms, Inc. and affiliates |
| 12 andre pakker, f.eks. Remote DOM, Preact Signals, htm | App-kjøretiden | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Forfatterne deres |

Alle 37 komponentene, hver med full lisenstekst, finner du i appen under **Åpen kildekode-lisenser** (lenket nederst på startsiden) og i `THIRD-PARTY-NOTICES.md` i appens kildekode.
