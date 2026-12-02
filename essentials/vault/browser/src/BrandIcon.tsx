/** Reuse the packaged toolbar artwork without exposing it to host pages. */
export function BrandIcon({ decorative = false }: { decorative?: boolean }) {
  return (
    <img
      className="vault-brand-icon"
      src={chrome.runtime.getURL('icons/48.png')}
      alt={decorative ? '' : 'Vault'}
      width={24}
      height={24}
    />
  )
}
