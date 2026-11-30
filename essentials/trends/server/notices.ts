type Notice = { title: string; body: string }

/** The reviewers' notice about new ideas, in every language the platform speaks. */
export function NOTICES(topic: string, n: number): Record<'en' | 'de' | 'nb' | 'pl', Notice> {
  const pl = n === 1 ? 'nowy pomysł' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'nowe pomysły' : 'nowych pomysłów'
  return {
    en: { title: `${n} new ${n === 1 ? 'idea' : 'ideas'} for ${topic}`, body: 'OpenTrends found what is working right now. Approve, edit or dismiss them.' },
    de: { title: `${n} ${n === 1 ? 'neue Idee' : 'neue Ideen'} für ${topic}`, body: 'OpenTrends hat gefunden, was gerade funktioniert. Freigeben, bearbeiten oder verwerfen.' },
    nb: { title: `${n} ${n === 1 ? 'ny idé' : 'nye ideer'} for ${topic}`, body: 'OpenTrends fant det som fungerer akkurat nå. Godkjenn, rediger eller forkast dem.' },
    pl: { title: `${n} ${pl}: ${topic}`, body: 'OpenTrends znalazł to, co teraz działa. Zatwierdź, edytuj lub odrzuć.' },
  }
}
