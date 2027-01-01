// Where someone was before this page, kept with each step of the browser's own history, so a way back leads
// to the page they came from. How many steps into the app this page is, and the page before it.
const mine = () => ({ depth: 0, from: null, ...history.state?.trail })
let trail = mine()
let here = location.pathname
// On the way back because the app asked, so a form that was just saved must not ask about it.
let leaving = false
let staying = false
// When the app last went back.
let stepped = -Infinity

const keep = () => History.prototype.replaceState.call(history, { ...history.state, trail }, '')
// wouter sends these two on every move inside the app. This hears them first, before the next page is drawn.
addEventListener('pushState', () => {
  stepped = -Infinity
  leaving = false
  trail = { depth: trail.depth + 1, from: here }
  keep()
  moved()
})
addEventListener('replaceState', () => { keep(); moved() })
addEventListener('popstate', () => {
  trail = mine()
  here = location.pathname
  setTimeout(() => { leaving = false })
}, true)

// A new page starts at its top. Going back, the browser puts it where it was.
function moved() {
  if (here !== location.pathname && !staying) scrollTo(0, 0)
  here = location.pathname
}

// Puts a page back that the phone's own back button was leaving.
export function stay(url) {
  staying = true
  history.pushState(null, '', url)
  staying = false
}
export const isLeaving = () => leaving

// For the arrow: a second quick tap must not go back twice, also when the page before has its arrow in the same place.
export const justWentBack = () => performance.now() - stepped < 500
function steps(n) {
  if (leaving) return
  stepped = performance.now()
  leaving = true
  setTimeout(() => { leaving = false }, 1000)
  history.go(-n)
}

// The page they came from, or the given one when this page was opened from outside the app.
export const goBack = (go, to) => (trail.depth ? steps(1) : go(to, { replace: true }))
// On to the given page. When they came from there it goes back to it, so nobody has to go back through a form.
export const goOn = (go, to) => (trail.depth && trail.from === to.split('?')[0] ? steps(1) : go(to, { replace: true }))
// From the form of something that is gone now: past its own page too.
export function goPast(go, to) {
  if (leaving) return
  if (trail.depth !== 1) return trail.depth ? steps(2) : go(to, { replace: true })
  // Its own page is the first one here, so that one becomes the given page.
  addEventListener('popstate', () => go(to, { replace: true }), { once: true })
  steps(1)
}
