function memoryStorage(): Storage {
  const kept = new Map<string, string>()
  return {
    get length() {
      return kept.size
    },
    clear: () => kept.clear(),
    getItem: (key) => kept.get(key) ?? null,
    key: (index) => [...kept.keys()][index] ?? null,
    removeItem: (key) => void kept.delete(key),
    setItem: (key, value) => void kept.set(key, String(value)),
  }
}

export function keepStorageUsable(frame: { localStorage: Storage }): void {
  try {
    void frame.localStorage
  } catch {
    Object.defineProperty(frame, 'localStorage', { configurable: true, value: memoryStorage() })
  }
}
