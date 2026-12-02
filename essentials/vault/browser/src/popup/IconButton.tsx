import type { ReactNode, Ref } from 'react'

const icons = {
  back: <path d="m12 19-7-7 7-7m-7 7h14" />,
  settings: <><path d="M4 6h16M4 12h16M4 18h16" /><path d="M8 3v6m8 0v6m-6 0v6" strokeWidth="3" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  show: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>,
  hide: <><path d="M3 3l18 18M10 5.3a9 9 0 0 1 2-.3c6 0 10 7 10 7a18 18 0 0 1-3 3.6M6.7 6.7A18 18 0 0 0 2 12s4 7 10 7a9 9 0 0 0 4.3-1.2" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>,
  fill: <path d="M4 4h16v16H4zm4 5h8m-8 6h4m2 1 2 2 4-4" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
} satisfies Record<string, ReactNode>

export function IconButton({ icon, label, onClick, describedBy, expanded, controls, buttonRef }: {
  icon: keyof typeof icons; label: string; onClick: () => void; describedBy?: string; expanded?: boolean; controls?: string; buttonRef?: Ref<HTMLButtonElement>
}) {
  return (
    <button ref={buttonRef} type="button" className="button button-ghost icon-button" aria-label={label} title={label}
      aria-describedby={describedBy} aria-expanded={expanded} aria-controls={controls} onClick={onClick}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {icons[icon]}
      </svg>
    </button>
  )
}
