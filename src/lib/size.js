// Everything is drawn larger on a very big screen, and larger again on a TV, which is watched from across the room.
// [at least this wide, and this high, times larger]
const BIG = [[5000, 2590, 3], [3400, 1790, 2.2], [2400, 1190, 1.5], [1800, 940, 1.2]]
const TV = [[3400, 0, 3.5], [1800, 0, 1.75], [1200, 0, 1.25]]

export function times({ tv, inner, outer }) {
  // The browser's own Ctrl and + makes the page inside narrower but not the window, so it is the window that counts.
  const [wide, high] = tv || !outer[0] ? inner : outer
  const step = (tv ? TV : BIG).find(([w, h]) => wide >= w && high >= h)?.[2] ?? 1
  if (tv) return step
  // Never so large that the page has less room than a tablet, and still a little larger with each step of Ctrl and +.
  return Math.max(1, Math.min(step, (inner[0] / 1000) ** .7))
}

export function fitScreen(tv) {
  if (!CSS.supports('zoom', '1')) return
  const fit = () => document.documentElement.style.setProperty('--zoom', times({ tv, inner: [innerWidth, innerHeight], outer: [outerWidth, outerHeight] }))
  addEventListener('resize', fit)
  fit()
}
