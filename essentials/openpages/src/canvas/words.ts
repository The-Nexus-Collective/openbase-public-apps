import { createContext, useContext } from 'react'

const en = {
  untitled: 'Untitled',
  addIcon: 'Add icon',
  addCover: 'Add cover',
  changeCover: 'Change cover',
  removeCover: 'Remove cover',
  removeIcon: 'Remove',
  uploadPicture: 'Upload a picture',
  icon: 'Icon',
  locked: 'This page is locked. Unlock it in the page menu to change it.',
  noHeadings: 'Add headings to the page and they are listed here.',
  contents: 'Contents',
  callout: 'Callout',
  calloutHint: 'A highlighted note with an icon',
  tableOfContents: 'Table of contents',
  tableOfContentsHint: 'The headings of the page as links',
  bookmark: 'Bookmark',
  bookmarkHint: 'A link to a web page as a card',
  pasteLink: 'Paste a link and press Enter',
  bookmarkTitle: 'Title',
  other: 'Other',
}

export type Words = typeof en

const de: Words = {
  untitled: 'Ohne Titel',
  addIcon: 'Symbol hinzufügen',
  addCover: 'Titelbild hinzufügen',
  changeCover: 'Titelbild ändern',
  removeCover: 'Titelbild entfernen',
  removeIcon: 'Entfernen',
  uploadPicture: 'Bild hochladen',
  icon: 'Symbol',
  locked: 'Diese Seite ist gesperrt. Entsperre sie im Seitenmenü, um sie zu ändern.',
  noHeadings: 'Füge der Seite Überschriften hinzu, dann stehen sie hier.',
  contents: 'Inhalt',
  callout: 'Hinweis',
  calloutHint: 'Eine hervorgehobene Notiz mit Symbol',
  tableOfContents: 'Inhaltsverzeichnis',
  tableOfContentsHint: 'Die Überschriften der Seite als Links',
  bookmark: 'Lesezeichen',
  bookmarkHint: 'Ein Link auf eine Webseite als Karte',
  pasteLink: 'Link einfügen und Enter drücken',
  bookmarkTitle: 'Titel',
  other: 'Sonstige',
}

const nb: Words = {
  untitled: 'Uten tittel',
  addIcon: 'Legg til ikon',
  addCover: 'Legg til forsidebilde',
  changeCover: 'Bytt forsidebilde',
  removeCover: 'Fjern forsidebilde',
  removeIcon: 'Fjern',
  uploadPicture: 'Last opp et bilde',
  icon: 'Ikon',
  locked: 'Denne siden er låst. Lås den opp i sidemenyen for å endre den.',
  noHeadings: 'Legg til overskrifter på siden, så vises de her.',
  contents: 'Innhold',
  callout: 'Merknad',
  calloutHint: 'En uthevet merknad med ikon',
  tableOfContents: 'Innholdsfortegnelse',
  tableOfContentsHint: 'Overskriftene på siden som lenker',
  bookmark: 'Bokmerke',
  bookmarkHint: 'En lenke til en nettside som et kort',
  pasteLink: 'Lim inn en lenke og trykk Enter',
  bookmarkTitle: 'Tittel',
  other: 'Annet',
}

const pl: Words = {
  untitled: 'Bez tytułu',
  addIcon: 'Dodaj ikonę',
  addCover: 'Dodaj okładkę',
  changeCover: 'Zmień okładkę',
  removeCover: 'Usuń okładkę',
  removeIcon: 'Usuń',
  uploadPicture: 'Prześlij obraz',
  icon: 'Ikona',
  locked: 'Ta strona jest zablokowana. Odblokuj ją w menu strony, aby ją zmienić.',
  noHeadings: 'Dodaj nagłówki do strony, a pojawią się tutaj.',
  contents: 'Spis treści',
  callout: 'Wyróżnienie',
  calloutHint: 'Wyróżniona notatka z ikoną',
  tableOfContents: 'Spis treści',
  tableOfContentsHint: 'Nagłówki strony jako linki',
  bookmark: 'Zakładka',
  bookmarkHint: 'Link do strony internetowej jako karta',
  pasteLink: 'Wklej link i naciśnij Enter',
  bookmarkTitle: 'Tytuł',
  other: 'Inne',
}

const TABLE: Record<string, Words> = { en, de, nb, no: nb, pl }

export const wordsFor = (locale: string): Words => TABLE[locale.slice(0, 2).toLowerCase()] ?? en

export const WordsContext = createContext<Words>(en)
export const useWords = () => useContext(WordsContext)

export const EMOJI = [
  '📄', '📝', '📌', '📎', '📚', '📖', '📒', '📓', '📔', '📕', '📗', '📘', '📙', '🗂️', '🗃️', '🗄️',
  '📁', '📂', '📅', '📆', '🗓️', '📊', '📈', '📉', '🧾', '📋', '✏️', '🖊️', '🖋️', '🖌️', '🖍️', '🔖',
  '💡', '🔥', '⭐', '🌟', '✨', '⚡', '🎯', '🚀', '🏁', '🏆', '🥇', '🎉', '🎁', '🎨', '🎬', '🎵',
  '✅', '☑️', '❗', '❓', '⚠️', '🚧', '🔒', '🔓', '🔑', '🛠️', '⚙️', '🧩', '🧪', '🔬', '🧭', '🗺️',
  '💬', '💭', '📣', '📢', '🔔', '📮', '✉️', '📧', '📞', '💻', '🖥️', '📱', '⌨️', '🖱️', '💾', '🌐',
  '👋', '👍', '👏', '🙌', '🤝', '💪', '🧠', '👀', '❤️', '💙', '💚', '💛', '💜', '🧡', '🖤', '🤍',
  '🏠', '🏢', '🏫', '🏥', '🏭', '🏗️', '🌍', '🌱', '🌳', '🌸', '🍀', '☀️', '🌙', '🌈', '☁️', '❄️',
  '☕', '🍎', '🍕', '🍰', '🧁', '🍽️', '✈️', '🚗', '🚲', '⛵', '🧳', '💼', '💰', '💳', '🛒', '📦',
]
