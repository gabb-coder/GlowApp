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

export function listen() {
  addEventListener('keydown', (e) => {
    const way = WAYS[e.key]
    if (!way || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    const at = document.activeElement
    const across = way[0] !== 0
    // Left and right still move along a slider, and through what is typed until its end.
    if (across && (at?.matches('input[type="range"]') || typing(at, way[0]))) return
    const room = document.querySelector('dialog[open]') ?? document
    const stops = [...room.querySelectorAll(STOPS)].filter((el) => el !== at && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
    const start = at && at !== document.body && room.contains(at) ? at.getBoundingClientRect() : { left: innerWidth / 2, right: innerWidth / 2, top: 0, bottom: 0, width: 0, height: 0 }
    const found = stops[next(start, stops.map((el) => el.getBoundingClientRect()), way)]
    // Nothing that way: the page scrolls as usual, so words with nothing to press can still be read.
    if (!found) {
      // The arrows would choose something else in a closed list, without anyone meaning to.
      if (at?.matches('select')) { e.preventDefault(); scrollBy({ top: way[1] * innerHeight / 2, behavior: 'smooth' }) }
      return
    }
    const box = found.getBoundingClientRect()
    // Too far to jump to without passing words nobody has read yet.
    if (!across && (box.top > innerHeight * 1.6 || box.bottom < -innerHeight * .6)) return
    e.preventDefault()
    found.focus({ preventScroll: true })
    found.scrollIntoView({ block: across ? 'nearest' : 'center', behavior: 'smooth' })
  })
}
