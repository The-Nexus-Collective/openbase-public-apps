export const REQUEST_STATES = ['pending', 'approved', 'rejected', 'withdrawn'] as const
export type RequestState = (typeof REQUEST_STATES)[number]

/** What the trail records: a request made, people asked, a substitute added, a reminder, an escalation, a step given to others, a vote, the result. */
export const TRAIL_EVENTS = ['requested', 'asked', 'substitute', 'reminded', 'escalated', 'reassigned', 'approved', 'rejected', 'withdrawn', 'completed'] as const
export type TrailEvent = (typeof TRAIL_EVENTS)[number]
