const en = {
  relationTwoWay: 'Show on {database}',
  relationTwoWayHint: 'Adds a relation there that lists the rows linking to each of its rows. Both sides stay in step; turning it off keeps both properties.',
  relationTwoWayName: 'Name of the property there',
  rowsWindow: 'Rows {from}–{to} of {total}',
  rowsNext: 'Next {n} rows',
  rowsPrevious: 'Previous rows',
  dashboardSourceHint: 'Views of this database and of its other data sources. The dashboard\'s filters apply to another database where it has a property of the same name and type.',
  mixSources: 'Show rows of every data source',
  mixedReadOnly: 'This row belongs to another data source; open it to change it.',
}

export type MoreWords = typeof en

const de: MoreWords = {
  relationTwoWay: 'In {database} anzeigen',
  relationTwoWayHint: 'Fügt dort eine Relation hinzu, die zu jeder Zeile die Zeilen zeigt, die auf sie verweisen. Beide Seiten bleiben gleich; beim Ausschalten bleiben beide Eigenschaften erhalten.',
  relationTwoWayName: 'Name der Eigenschaft dort',
  rowsWindow: 'Zeilen {from}–{to} von {total}',
  rowsNext: 'Nächste {n} Zeilen',
  rowsPrevious: 'Vorherige Zeilen',
  dashboardSourceHint: 'Ansichten dieser Datenbank und ihrer anderen Datenquellen. Die Filter des Dashboards gelten in einer anderen Datenbank, wo sie eine Eigenschaft mit gleichem Namen und Typ hat.',
  mixSources: 'Zeilen aller Datenquellen zeigen',
  mixedReadOnly: 'Diese Zeile gehört zu einer anderen Datenquelle; öffne sie, um sie zu ändern.',
}

const nb: MoreWords = {
  relationTwoWay: 'Vis i {database}',
  relationTwoWayHint: 'Legger til en relasjon der som viser radene som lenker til hver av radene. Begge sider holdes like; slår du det av, beholdes begge egenskapene.',
  relationTwoWayName: 'Navn på egenskapen der',
  rowsWindow: 'Rad {from}–{to} av {total}',
  rowsNext: 'Neste {n} rader',
  rowsPrevious: 'Forrige rader',
  dashboardSourceHint: 'Visninger av denne databasen og de andre datakildene dens. Dashbordets filtre gjelder i en annen database der den har en egenskap med samme navn og type.',
  mixSources: 'Vis rader fra alle datakilder',
  mixedReadOnly: 'Denne raden hører til en annen datakilde; åpne den for å endre den.',
}

const pl: MoreWords = {
  relationTwoWay: 'Pokaż w {database}',
  relationTwoWayHint: 'Dodaje tam relację, która przy każdym wierszu pokazuje wiersze z nim powiązane. Obie strony pozostają zgodne; po wyłączeniu obie właściwości zostają.',
  relationTwoWayName: 'Nazwa właściwości tam',
  rowsWindow: 'Wiersze {from}–{to} z {total}',
  rowsNext: 'Następne {n} wierszy',
  rowsPrevious: 'Poprzednie wiersze',
  dashboardSourceHint: 'Widoki tej bazy danych i jej innych źródeł danych. Filtry pulpitu działają w innej bazie tam, gdzie ma ona właściwość o tej samej nazwie i typie.',
  mixSources: 'Pokaż wiersze wszystkich źródeł danych',
  mixedReadOnly: 'Ten wiersz należy do innego źródła danych; otwórz go, aby go zmienić.',
}

export const moreWords = { en, de, nb, pl }
