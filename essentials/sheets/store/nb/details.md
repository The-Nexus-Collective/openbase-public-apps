## Excel-regneark der de ligger

OpenSheets åpner hver .xlsx i disken din i et fullverdig regneark, rett i nettleseren. Ingenting konverteres eller importeres: filen forblir en Excel-arbeidsbok, og kolleger som bruker Microsoft Excel, jobber videre med den samme filen.

## Dette gjør OpenSheets

- **Ekte regneark:** formler som regnes ut mens du skriver, tall- og valutaformater, fyllfarger, kantlinjer, sammenslåtte celler og flere ark per arbeidsbok.
- **Diagrammer:** diagrammer i arbeidsboken vises og beholdes som de er.
- **Versjoner:** hver lagring blir en ny versjon av filen i disken, og tidligere versjoner blir værende.
- **Samarbeid:** flere personer redigerer den samme arbeidsboken samtidig.
- **Deling i disken:** disken bestemmer hvem som leser og hvem som redigerer; OpenSheets legger ikke til egne tillatelser.
- **Assistenten:** leser ark som tabeller, lager nye regneark og fyller inn verdier og formler.
- **Nytt og åpne:** lag regneark i en hvilken som helst mappe i disken, eller åpne en .xlsx fra disken eller datamaskinen.

## Åpen kildekode

OpenSheets er bygget på **[BetterOffice](https://betteroffice.dev)**, en kontorpakke med åpen kildekode for nettet fra The OpenOOXML Project. Regnearkredigeringen, Excel-fil- og beregningsmotoren og oversettelsene kommer fra BetterOffice og brukes uendret under Apache License 2.0. BetterOffice er et uavhengig prosjekt; at det nevnes, betyr ikke at det anbefaler OpenSheets.

| Komponent | Brukes til | Lisens | Opphavsrett |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/xlsx`, `xlsx-react`, `xlsx-i18n` | Regnearkredigering, Excel-fil- og beregningsmotor, oversettelser | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Brukergrensesnitt | MIT | Meta Platforms, Inc. and affiliates |
| 12 andre pakker, f.eks. Remote DOM, Preact Signals, htm | App-kjøretiden | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Forfatterne deres |

Alle 18 komponentene, hver med full lisenstekst, finner du i appen under **Åpen kildekode-lisenser** (lenket nederst på startsiden) og i `THIRD-PARTY-NOTICES.md` i appens kildekode.
