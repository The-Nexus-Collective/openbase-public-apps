import { hostOf, useAskedCard, useFileSource, WEB } from './link-cards'

export function LinkMentionView({ url, label, icon }: { url: string; label: string; icon: string }) {
  useAskedCard(url, !label)
  const source = useFileSource(icon)
  return (
    <a className="link-mention" href={WEB.test(url) ? url : undefined} target="_blank" rel="noopener noreferrer">
      {source ? <img className="link-mention-icon" src={source} alt="" /> : null}
      <span>{label || hostOf(url)}</span>
    </a>
  )
}
