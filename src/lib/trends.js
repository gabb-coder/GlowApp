// Out of everyone on the lists, how many came. Nothing when nobody was on them.
const share = (meetings) => {
  const total = meetings.reduce((sum, m) => sum + m.total, 0)
  return total ? Math.round(meetings.reduce((sum, m) => sum + m.here, 0) / total * 100) : null
}

// The last four meetings, and the four before when there are that many.
export const lately = (meetings) => ({
  n: Math.min(4, meetings.length), now: share(meetings.slice(-4)), before: meetings.length >= 8 ? share(meetings.slice(-8, -4)) : null })

// The top of the scale: a round number with a whole one halfway.
export const scale = (most) => (most <= 10 ? Math.max(2, Math.ceil(most / 2) * 2) : Math.ceil(most / 10) * 10)
