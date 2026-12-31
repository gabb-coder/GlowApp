// TVs keep the browser they were sold with, so some are years old. These are the newer things the app
// uses, for a browser that lacks them. Keep this the first import in main.jsx.
const add = (on, name, value) => { if (!on[name]) Object.defineProperty(on, name, { value, writable: true, configurable: true }) }

function at(n) { const i = Math.trunc(n) || 0; return this[i < 0 ? this.length + i : i] }
add(Array.prototype, 'at', at)
add(String.prototype, 'at', at)
add(Array.prototype, 'findLast', function findLast(test, self) {
  for (let i = this.length - 1; i >= 0; i--) if (test.call(self, this[i], i, this)) return this[i]
})
add(Array.prototype, 'toReversed', function toReversed() { return [...this].reverse() })
add(Object, 'hasOwn', (on, key) => Object.prototype.hasOwnProperty.call(on, key))
if (globalThis.crypto) add(crypto, 'randomUUID', () => {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128
  return [...b].map((n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('')
})
// A box over the page.
const Box = (globalThis.HTMLDialogElement ?? HTMLElement).prototype
add(Box, 'showModal', function showModal() {
  this.setAttribute('open', '')
  this.classList.add('stand-in')
  this.querySelector('input, select, textarea, button')?.focus()
})
add(Box, 'close', function close() { this.removeAttribute('open') })
