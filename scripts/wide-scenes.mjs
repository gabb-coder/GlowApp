// Draws the wide pictures for tablets, computers and TVs from the phone ones: the same picture in its place,
// with more hills, trees, stars and lanterns on both sides. Run it again after changing a picture: node scripts/wide-scenes.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const WIDTH = 2400
// Where the phone's picture starts. The ones with everything in the middle stay in the middle.
const SIDE = 1400, MIDDLE = (WIDTH - 390) / 2
// The colour of what stands on the hills, and what that is.
const scenes = {
  camp: [SIDE, '#3E4274', 'pine'], cell: [SIDE, '#1B2654', 'pine'], home: [SIDE, '#2F3D72', 'round'], join: [SIDE, '#202B5E', 'pine'], form: [SIDE],
  worship: [SIDE], quiz: [SIDE, '#2F3D72', 'house'], results: [MIDDLE], verse: [MIDDLE, '#202B5E', 'round'],
}
const n = (x) => Number(x.toFixed(1))

for (const [name, [start, colour, kind]] of Object.entries(scenes)) {
  const file = new URL(`../src/art/scene-${name}.svg`, import.meta.url)
  let svg = readFileSync(file, 'utf8')
  const height = Number(svg.match(/viewBox="0 0 390 (\d+)"/)[1])
  let seed = name.length * 7919 + height
  const any = (from, to) => { seed = (seed * 48271) % 2147483647; return from + (to - from) * (seed / 2147483647) }

  // More hill, from the edge of the phone's picture outwards, carrying on at the slope it left with.
  const more = (y, slope, side, long) => {
    const knots = [[0, y, slope * side]]
    for (let x = any(120, 170), up = slope * side > 0; x < long + 200; x += any(130, 190), up = !up) knots.push([x, y + (up ? 1 : -1) * any(3, 13), 0])
    return knots.slice(1).map(([x, to], i) => {
      const [was, from, lean] = knots[i], third = (x - was) / 3
      return { from: [side * was, from], a: [side * (was + third), from + lean * third], b: [side * (x - third), to], to: [side * x, to] }
    })
  }
  const curve = ({ a, b, to }) => `C${[...a, ...b, ...to].map(n).join(' ')}`
  let hill = 0
  svg = svg.replace(/<path d="M0 (\d+) Q(\d+) (\d+) (\d+) (\d+) T(\d+) (\d+) T?([^V]*)V(\d+) H0 Z"/g, (whole, y, qx, qy, x2, y2, x3, y3, rest, floor) => {
    // The end of the hill, whether it has two bends or three.
    const points = [[+x2, +y2], [+x3, +y3], ...(rest.trim() ? [rest.trim().split(' ').map(Number)] : [])]
    let ctrl = [+qx, +qy]
    for (let i = 1; i < points.length; i++) ctrl = [2 * points[i - 1][0] - ctrl[0], 2 * points[i - 1][1] - ctrl[1]]
    const [endX, endY] = points.at(-1)
    const left = more(+y, (qy - y) / qx, -1, start), right = more(endY, (endY - ctrl[1]) / (endX - ctrl[0]), 1, WIDTH - start - 390).map((p) => Object.fromEntries(Object.entries(p).map(([k, [x, h]]) => [k, [x + endX, h]])))
    const back = left.toReversed().map((p) => curve({ a: p.b, b: p.a, to: p.from }))
    const path = `<path d="M${left.at(-1).to.map(n).join(' ')} ${back.join(' ')} Q${qx} ${qy} ${x2} ${y2} T${x3} ${y3} ${rest.trim() ? `T${rest.trim()} ` : ''}${right.map(curve).join(' ')} V${floor} H${n(left.at(-1).to[0])} Z"`
    hill += 1
    if (hill !== 2 || !kind) return path
    // Small groups of trees or houses on the middle hill, standing where it has its knots.
    const group = [...left, ...right].filter(() => any(0, 1) < .62).map(({ to: [x, h] }) => Array.from({ length: Math.round(any(1, 3)) }, (_, i) => {
      const at = `translate(${n(x + i * any(17, 24))} ${n(h + 4)}) scale(${n(any(.7, 1.1))})`
      if (kind === 'pine') return `<g transform="${at}"><path d="M-9 -8 L0 -26 L9 -8 Z"/><path d="M-11 1 L0 -18 L11 1 Z"/></g>`
      if (kind === 'house' && i === 0) return `<g transform="${at}"><rect x="-22" y="-26" width="44" height="28"/><rect x="-25" y="-29" width="50" height="5" rx="1.5"/><rect x="-13" y="-17" width="8" height="8" rx="2" fill="#FFD98A"/><rect x="6" y="-17" width="8" height="8" rx="2" fill="#FFD98A"/></g>`
      return `<g transform="${at}"><rect x="-1.2" y="-8" width="2.4" height="9"/><ellipse cx="0" cy="-15" rx="7.5" ry="10"/></g>`
    }).join('')).join('')
    return `<g fill="${colour}">${group}</g>${path}`
  })

  const out = (x) => x < -20 || x > 410
  const sky = height * (name === 'verse' ? .62 : .5)
  let extra = ''
  for (let x = -start + 10; x < WIDTH - start; x += any(28, 60)) if (out(x)) extra += `<circle cx="${n(x)}" cy="${n(any(6, sky))}" r="${n(any(.7, 1.3))}" fill="#fff" opacity="${n(any(.4, .9))}"/>`
  if (name === 'worship') {
    extra = ''
    // The lights and the crowd go on in the same rhythm.
    const lamps = [['#FFC765', .16, '#FFE3A8', 16], ['#F49A86', .18, '#FFC5B5', 12], ['#FFE3A8', .17, '#FFEFCB', 14], ['#A9B8F5', .2, '#C9D3FA', 12]]
    for (let i = 0, x = -start + 40; x < WIDTH - start; x += any(80, 130), i++) if (x < -50 || x > 440) {
      const [beam, faint, lamp, r] = lamps[i % 4]
      extra += `<path d="M${n(x)} -10 L${n(x - any(20, 90))} 230 H${n(x + any(20, 90))} Z" fill="${beam}" opacity="${faint}"/><circle cx="${n(x)}" cy="0" r="${r}" fill="${lamp}" opacity=".8"/>`
    }
    const arm = (d) => `<path d="${d}" fill="none" stroke="#141E46" stroke-width="6" stroke-linecap="round"/>`
    for (let i = -60; i < 60; i++) {
      const x = 48 * Math.floor(i / 2) + (i % 2 ? 0 : -18), y = [151, 148, 153, 150, 155][((i % 5) + 5) % 5]
      if (x < -start - 20 || x > WIDTH - start + 20 || (x > -30 && x < 430)) continue
      extra += `<circle cx="${x}" cy="${y}" r="9.5" fill="#141E46"/><path d="M${x - 15} ${y + 44} Q${x - 15} ${y + 12} ${x} ${y + 11} Q${x + 15} ${y + 12} ${x + 15} ${y + 44} Z" fill="#141E46"/>`
      if (any(0, 1) < .3) extra += arm(`M${x - 11} ${y + 22} Q${x - 19} ${y - 2} ${x - 15} ${y - 24}`)
      if (any(0, 1) < .3) extra += arm(`M${x + 11} ${y + 22} Q${x + 19} ${y - 2} ${x + 16} ${y - 26}`)
    }
  } else {
    // A lantern now and then, but not where the words are.
    const lanterns = name === 'verse' ? [-820, -610, -400, 790, 1010, 1240] : name === 'results' ? [-760, -420, -170, 560, 820, 1130] : [-1210, -980, -740, 560, 830]
    for (const x of lanterns) {
      const y = n(any(height * .1, height * (name === 'verse' ? .5 : .42))), size = n(any(.3, .62))
      extra += `<g transform="translate(${x} ${y}) rotate(${n(any(-8, 8))}) scale(${size})"><circle r="34" fill="url(#shalo)"/><path d="M-11 -13 Q-10 -18 0 -18.5 Q10 -18 11 -13 L8.5 12 Q0 16 -8.5 12 Z" fill="url(#slan)"/><ellipse cx="0" cy="12" rx="7.4" ry="2.4" fill="#FFF3CC"/></g>`
    }
  }
  svg = svg.replace(`viewBox="0 0 390 ${height}"`, `viewBox="${-start} 0 ${WIDTH} ${height}"`)
    .replace(new RegExp(`<rect width="390" height="${height}" fill="url\\(#ssky\\)"/>`), `<rect x="${-start}" width="${WIDTH}" height="${height}" fill="url(#ssky)"/>`)
  // The verse is wider here than on a phone, so the lanterns beside it stand further apart.
  if (name === 'verse') for (const [from, to] of [[52, -66], [346, 458], [26, -170], [366, 560]]) svg = svg.replace(`<g transform="translate(${from} `, () => `<g transform="translate(${to} `)
  // Behind the picture itself, so nothing new covers it. In front of the lights, for the crowd.
  const first = svg.indexOf('/>', svg.indexOf('</defs>')) + 2
  svg = name === 'worship' ? svg.replace('</svg>', `${extra}</svg>`) : svg.slice(0, first) + extra + svg.slice(first)
  writeFileSync(new URL(`../src/art/wide-${name}.svg`, import.meta.url), svg)
}
