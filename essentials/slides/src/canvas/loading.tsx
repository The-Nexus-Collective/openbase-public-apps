import './loading.css'

const WORDS = {
  en: 'Opening presentation…',
  de: 'Präsentation wird geöffnet…',
  pl: 'Otwieranie prezentacji…',
  nb: 'Åpner presentasjonen…',
}

function words(locale: string) {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return WORDS[(lang === 'no' || lang === 'nn' ? 'nb' : lang) as keyof typeof WORDS] ?? WORDS.en
}

/** Shown while the file opens: the editor's engine is several megabytes and starts in a worker. */
export function Loading({ locale }: { locale: string }) {
  return (
    <div className="ob-loading" role="status" aria-live="polite">
      <span className="ob-loading-spinner" aria-hidden="true" />
      <span>{words(locale)}</span>
    </div>
  )
}
