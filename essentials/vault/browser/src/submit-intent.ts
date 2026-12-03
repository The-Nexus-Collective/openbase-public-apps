// Match a short-lived, single-use gesture to the particular form being submitted.
const TTL_MS = 500

export class SubmitIntent<T extends object> {
  #pending: { form: T; at: number } | null = null

  remember(form: T | null, now: number): void {
    this.#pending = form ? { form, at: now } : null
  }

  consume(form: T, trusted: boolean, now: number): boolean {
    const pending = this.#pending
    if (!trusted || pending?.form !== form) return false
    this.#pending = null
    return now >= pending.at && now - pending.at <= TTL_MS
  }
}
