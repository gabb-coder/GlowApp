// A TV's own browser says so in its name. There the app is drawn larger, and the arrow keys of the remote move around the page.
export const isTv = (name) => /\bTV\b|SmartTV|SMART-TV|Tizen(?!.*Mobile)|Web0S|webOS|HbbTV|NetCast|Viera|BRAVIA|AFT[A-Z]|CrKey|PlayStation|Xbox/i.test(name)

const WAYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const STOPS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]'
const middle = (box) => [box.left + box.width / 2, box.top + box.height / 2]

// The nearest thing that way. Straight ahead counts for more than close by but off to the side.
export function next(from, boxes, [x, y]) {
  const [fromX, fromY] = middle(from)
  let best = null
  boxes.forEach((box, i) => {
    const [toX, toY] = middle(box)
    if ((toX - fromX) * x + (toY - fromY) * y < 2) return
    // From edge to edge. Something that lies partly beside this one is not really ahead of it.
    const gap = x > 0 ? box.left - from.right : x < 0 ? from.left - box.right : y > 0 ? box.top - from.bottom : from.top - box.bottom
    const ahead = gap < -2 ? 300 : Math.max(gap, 0)
    // How far off to the side, once what they share is taken away.
    const aside = x ? Math.max(0, box.top - from.bottom, from.top - box.bottom) : Math.max(0, box.left - from.right, from.left - box.right)
    const off = Math.abs(x ? toY - fromY : toX - fromX)
    const far = ahead + aside * 4 + off * .3
    if (!best || far < best.far) best = { i, far }
  })
  return best ? best.i : -1
}

// Whether there is more of what is typed that way. An email address does not tell where the typing is.
function typing(el, way) {
  if (!el?.value || !el.matches('textarea, input') || /^(checkbox|radio|date|time|datetime-local|file)$/.test(el.type)) return false
  return el.selectionEnd === null || (way < 0 ? el.selectionEnd > 0 : el.selectionStart < el.value.length)
}

// With OK, a date or a time is opened for changing with the arrows, and closed again. Without this OK would send the form.
const CHANGES = 'input[type="date"], input[type="time"], input[type="datetime-local"]'
let changing = null
function change(el) {
  changing?.removeAttribute('data-changing')
  changing = el
  changing?.setAttribute('data-changing', '')
}

// OK in a line of typing would send the whole form. The key itself still works, so a TV can show its keyboard.
let typed = false
function ok(e) {
  const at = e.target
  typed = at.matches('input')
  if (at.matches('input[type="checkbox"], input[type="radio"]')) { e.preventDefault(); return e.repeat || at.click() }
  if (!at.matches(CHANGES)) return
  e.preventDefault()
  if (e.repeat) return
  // Android has a box of its own for dates and times.
  if (/Android/.test(navigator.userAgent) && at.showPicker) {
    try { at.showPicker() } catch { change(at) }
    return
  }
  change(changing === at ? null : at)
}

export function listen() {
  // Where they were, for when a button is switched off or a box closes under them.
  let last = null
  addEventListener('focusin', (e) => { last = e.target; if (changing && changing !== e.target) change(null) })
  addEventListener('pointerdown', () => { typed = false })
  addEventListener('submit', (e) => { if (typed) { e.preventDefault(); e.stopPropagation() } }, true)
  addEventListener('keydown', (e) => {
    typed = false
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Enter') return ok(e)
    const way = WAYS[e.key]
    if (!way) return
    const room = document.querySelector('dialog[open]') ?? document
    // What is in a closed list still has a size in newer browsers, but cannot be chosen.
    const shown = (el) => room.contains(el) && el.getClientRects().length > 0 && el.checkVisibility?.() !== false && getComputedStyle(el).visibility !== 'hidden'
    const active = document.activeElement
    const at = active && active !== document.body ? active : last && shown(last) ? last : null
    if (at && at === changing) return
    const across = way[0] !== 0
    // Left and right still move along a slider, and through what is typed until its end.
    if (across && (at?.matches('input[type="range"]') || typing(at, way[0]))) return
    // Older browsers measure things in the larger size, but not the screen.
    const unit = document.documentElement.getBoundingClientRect().width / innerWidth
    const wide = innerWidth * unit, tall = innerHeight * unit
    const start = at && room.contains(at) ? at.getBoundingClientRect() : { left: wide / 2, right: wide / 2, top: 0, bottom: 0, width: 0, height: 0 }
    const side = at?.closest('.side') ?? null
    const stops = [...room.querySelectorAll(STOPS)].map((el) => ({ el, box: el.getBoundingClientRect() })).filter(({ el, box }) => {
      if (el === at || !shown(el)) return false
      // Only left and right cross between the menu and the page.
      if (el.closest('.side') !== side) return across
      // Sideways never means a screen further up or down.
      return !across || Math.max(box.top - start.bottom, start.top - box.bottom) < tall / 3
    })
    const found = stops[next(start, stops.map(({ box }) => box), way)]
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    // Nothing that way, or too far to jump to without passing words nobody has read yet: the page scrolls.
    if (!found || (!across && (found.box.top > tall * 1.4 || found.box.bottom < -tall * .4))) {
      if (!across) { e.preventDefault(); (room === document ? window : room).scrollBy({ top: way[1] * innerHeight / 2, behavior }) }
      // The arrows would choose something else in a closed list or a date, without anyone meaning to.
      else if (at?.matches(`select, ${CHANGES}`)) e.preventDefault()
      return
    }
    e.preventDefault()
    found.el.focus({ preventScroll: true })
    found.el.scrollIntoView({ block: across || side ? 'nearest' : 'center', behavior })
  })
}
