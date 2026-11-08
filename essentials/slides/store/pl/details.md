## Prezentacje PowerPoint tam, gdzie są

OpenSlides otwiera każdy plik .pptx z Twojego dysku w pełnym edytorze slajdów, prosto w przeglądarce. Nic nie jest konwertowane ani importowane: plik pozostaje prezentacją PowerPoint, a osoby pracujące w Microsoft PowerPoint dalej pracują na tym samym pliku.

## Co potrafi OpenSlides

- **Prawdziwy edytor slajdów:** układy, tekst, kształty, obrazy, tabele i tła, z miniaturami slajdów do dodawania i usuwania.
- **Notatki prelegenta i prezentowanie:** pisz notatki do każdego slajdu i prezentuj na pełnym ekranie prosto z przeglądarki.
- **Wersje:** każdy zapis tworzy nową wersję pliku na dysku, a wcześniejsze wersje zostają.
- **Wspólna praca:** kilka osób edytuje tę samą prezentację jednocześnie.
- **Udostępnianie na dysku:** dysk decyduje, kto czyta, a kto edytuje; OpenSlides nie dodaje własnych uprawnień.
- **Asystent:** czyta prezentacje, tworzy nowe z konspektu, aktualizuje teksty i pisze notatki prelegenta.
- **Nowe i otwieranie:** twórz prezentacje w dowolnym folderze dysku albo otwórz plik .pptx z dysku lub komputera.

## Open source

OpenSlides opiera się na **[BetterOffice](https://betteroffice.dev)**, pakiecie biurowym open source dla przeglądarki od The OpenOOXML Project. Edytor slajdów, silnik plików PowerPoint, jego tłumaczenia i dołączone czcionki pochodzą z BetterOffice i są używane bez zmian na licencji Apache License 2.0. BetterOffice to niezależny projekt; wymienienie go nie oznacza, że poleca OpenSlides.

| Komponent | Do czego | Licencja | Prawa autorskie |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/pptx`, `pptx-react`, `pptx-i18n`, `fonts` | Edytor slajdów, silnik plików PowerPoint, tłumaczenia, ładowanie czcionek | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 rodzin czcionek: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 i inne | Czcionki o wymiarach czcionek Office | SIL Open Font License 1.1 | Poszczególne projekty czcionek |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Interfejs | MIT | Meta Platforms, Inc. and affiliates |
| Inne pakiety: 12, np. Remote DOM, Preact Signals, htm | Środowisko aplikacji | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Ich autorzy |

Wszystkie 37 komponentów wraz z pełnym tekstem licencji znajdziesz w aplikacji w sekcji **Licencje open source** (link na dole strony startowej) oraz w pliku `THIRD-PARTY-NOTICES.md` w kodzie źródłowym aplikacji.
