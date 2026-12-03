import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ask } from './ask'
import './styles.css'

// Rendering and refreshing a code are not activity. Only real input on
// the visible extension surface may renew the idle deadline.
let lastActivityAt = -Infinity
function reportActivity(event: Event): void {
  if (!event.isTrusted || document.visibilityState !== 'visible') return
  if (event instanceof KeyboardEvent && event.repeat) return
  const now = performance.now()
  if (now - lastActivityAt < 1_000) return
  lastActivityAt = now
  void ask({ type: 'activity' }).catch(() => undefined)
}

for (const type of ['pointerdown', 'keydown', 'wheel']) {
  document.addEventListener(type, reportActivity, { capture: true, passive: true })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
