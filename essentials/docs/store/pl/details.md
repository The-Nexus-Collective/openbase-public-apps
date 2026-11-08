## Dokumenty Word tam, gdzie są

OpenDocs otwiera każdy plik .docx z Twojego dysku w pełnym edytorze tekstu, prosto w przeglądarce. Nic nie jest konwertowane ani importowane: plik pozostaje dokumentem Word, a osoby pracujące w Microsoft Word dalej pracują na tym samym pliku.

## Co potrafi OpenDocs

- **Prawdziwy edytor tekstu:** style, czcionki, nagłówki, listy, tabele, obrazy, nagłówki i stopki stron, układ strony.
- **Śledzenie zmian i komentarze:** przeglądaj zmiany jak w Wordzie i akceptuj lub odrzucaj je pojedynczo albo wszystkie naraz.
- **Wersje:** każdy zapis tworzy nową wersję pliku na dysku, a wcześniejsze wersje zostają.
- **Wspólna praca:** kilka osób edytuje ten sam dokument jednocześnie.
- **Udostępnianie na dysku:** dysk decyduje, kto czyta, a kto edytuje; OpenDocs nie dodaje własnych uprawnień.
- **Asystent:** czyta dokumenty, przygotowuje nowe na podstawie Twoich notatek i proponuje zmiany jako śledzone zmiany, które akceptujesz lub odrzucasz.
- **Nowe i otwieranie:** twórz dokumenty w dowolnym folderze dysku albo otwórz plik .docx z dysku lub komputera.

## Open source

OpenDocs opiera się na **[BetterOffice](https://betteroffice.dev)**, pakiecie biurowym open source dla przeglądarki od The OpenOOXML Project. Edytor, silnik plików Word, jego tłumaczenia i dołączone czcionki pochodzą z BetterOffice i są używane bez zmian na licencji Apache License 2.0. BetterOffice to niezależny projekt; wymienienie go nie oznacza, że poleca OpenDocs.

| Komponent | Do czego | Licencja | Prawa autorskie |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/docx`, `docx-react`, `docx-i18n`, `fonts` | Edytor, silnik plików Word, tłumaczenia, ładowanie czcionek | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 rodzin czcionek: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 i inne | Czcionki o wymiarach czcionek Office | SIL Open Font License 1.1 | Poszczególne projekty czcionek |
| Ikony [Lucide](https://github.com/lucide-icons/lucide) i [Feather](https://github.com/feathericons/feather) | Ikony w panelu przeglądania | ISC, MIT | Lucide Icons and Contributors; Cole Bemis |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Interfejs | MIT | Meta Platforms, Inc. and affiliates |
| [Radix UI](https://github.com/radix-ui/primitives) (25 pakietów) | Menu i listy wyboru | MIT | WorkOS |
| Inne pakiety: 27, np. Floating UI, Sonner, Remote DOM | Pozycjonowanie, powiadomienia, środowisko aplikacji | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD | Ich autorzy |

Wszystkie 79 komponentów wraz z pełnym tekstem licencji znajdziesz w aplikacji w sekcji **Licencje open source** (link na dole strony startowej) oraz w pliku `THIRD-PARTY-NOTICES.md` w kodzie źródłowym aplikacji.
