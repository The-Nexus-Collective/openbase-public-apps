## Arkusze Excel tam, gdzie są

OpenSheets otwiera każdy plik .xlsx z Twojego dysku w pełnym arkuszu kalkulacyjnym, prosto w przeglądarce. Nic nie jest konwertowane ani importowane: plik pozostaje skoroszytem Excel, a osoby pracujące w Microsoft Excel dalej pracują na tym samym pliku.

## Co potrafi OpenSheets

- **Prawdziwy arkusz kalkulacyjny:** formuły przeliczane podczas pisania, formaty liczb i walut, wypełnienia, obramowania, scalone komórki i wiele arkuszy w skoroszycie.
- **Wykresy:** wykresy w skoroszycie są wyświetlane i pozostają bez zmian.
- **Wersje:** każdy zapis tworzy nową wersję pliku na dysku, a wcześniejsze wersje zostają.
- **Wspólna praca:** kilka osób edytuje ten sam skoroszyt jednocześnie.
- **Udostępnianie na dysku:** dysk decyduje, kto czyta, a kto edytuje; OpenSheets nie dodaje własnych uprawnień.
- **Asystent:** czyta arkusze jako tabele, tworzy nowe arkusze i wpisuje wartości oraz formuły.
- **Nowe i otwieranie:** twórz arkusze w dowolnym folderze dysku albo otwórz plik .xlsx z dysku lub komputera.

## Open source

OpenSheets opiera się na **[BetterOffice](https://betteroffice.dev)**, pakiecie biurowym open source dla przeglądarki od The OpenOOXML Project. Edytor arkuszy, silnik plików i obliczeń Excel oraz jego tłumaczenia pochodzą z BetterOffice i są używane bez zmian na licencji Apache License 2.0. BetterOffice to niezależny projekt; wymienienie go nie oznacza, że poleca OpenSheets.

| Komponent | Do czego | Licencja | Prawa autorskie |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/xlsx`, `xlsx-react`, `xlsx-i18n` | Edytor arkuszy, silnik plików i obliczeń Excel, tłumaczenia | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Interfejs | MIT | Meta Platforms, Inc. and affiliates |
| Inne pakiety: 12, np. Remote DOM, Preact Signals, htm | Środowisko aplikacji | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Ich autorzy |

Wszystkie 18 komponentów wraz z pełnym tekstem licencji znajdziesz w aplikacji w sekcji **Licencje open source** (link na dole strony startowej) oraz w pliku `THIRD-PARTY-NOTICES.md` w kodzie źródłowym aplikacji.
