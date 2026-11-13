import { useEffect, useRef, useState } from 'react'

/** Text typed into a field, saved shortly after typing stops; a change from elsewhere replaces it. */
export function useDraft(value: string, save: (v: string) => void): [string, (v: string) => void] {
  const [draft, setDraft] = useState(value)
  const saved = useRef(value)
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    if (value !== saved.current) {
      saved.current = value
      setDraft(value)
    }
  }, [value])
  useEffect(() => {
    if (draft === saved.current) return
    const timer = setTimeout(() => {
      saved.current = draft
      saveRef.current(draft)
    }, 600)
    return () => clearTimeout(timer)
  }, [draft])
  return [draft, setDraft]
}
