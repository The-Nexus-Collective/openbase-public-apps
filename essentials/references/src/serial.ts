/** Work queued on one page: each call starts once the calls asked for before it ended, failed or not. */
export type Queue = <T>(work: () => Promise<T>) => Promise<T>

/**
 * A queue for the changes HR makes on one reference (OPEN-293): ticking a closing formula and then "Draft from the
 * sections" drafts with that formula, since the draft waits for the pick to be saved instead of reading the
 * reference before it.
 */
export function serial(): Queue {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work, work)
    last = next.catch(() => undefined)
    return next
  }
}
