export function monogram(title: string, locale: string): string {
  const first = [...title.trim()][0]
  return first ? first.toLocaleUpperCase(locale) : '•'
}
