import { normalize } from './catalog.js'
import { leg, basePlan, schedule, withCoffee, knownClosed } from './planner.js'
import { mealType, mealWindow, isBreak, compatibleHours, toMinutes } from './meals.js'
import { clock, dayAfter, showDay } from './util.js'

export function coordinates(raw) {
  let text = String(raw).trim().normalize('NFKC')
  try {
    text = decodeURIComponent(text)
  } catch {
    return null
  }
  // Google's @ point is the viewport, and isn't necessarily the destination.
  const m =
    text.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/i) ||
    text.match(
      /(?:^|[?&](?:q|query|destination|ll)=)\s*(-?\d{1,3}(?:\.\d+)?)\s*[,、\s]\s*\+?(-?\d{1,3}(?:\.\d+)?)(?=$|[&#])/i,
    )
  if (!m) return null
  const lat = +m[1],
    lng = +m[2]
  return lat >= 20 && lat <= 46 && lng >= 122 && lng <= 154 ? { lat, lng } : null
}
const same = (a, b) =>
  (a.id && a.id === b.id) ||
  (normalize(a.name) === normalize(b.name) && Math.hypot(a.lat - b.lat, a.lng - b.lng) < 0.001)
export function syncStops(site, saved) {
  const pool = site.spots
  const spots = (saved?.length ? saved : pool).map((p, i) => {
    const known = pool.find((q) => same(q, p))
    return { ...p, ...(p.custom ? {} : known), idx: i + 2 }
  })
  for (const q of pool) if (!spots.some((p) => same(p, q))) spots.push({ ...q, idx: spots.length + 2 })
  return { ...site, spots }
}
export function addIndex(s, p) {
  const previous = s.spots.find((q) => same(p, q))
  if (previous) return previous.idx
  const idx = s.spots.length + 2
  const q = { ...p, idx }
  s.spots.push(q)
  q.minutes = leg(s, 1, idx).min
  return idx
}
// Detail pages and saved trips can have different stop orders. Resolve the
// place on a private snapshot before remembering it as a manual addition.
export function addFromDetail(site, plan, place) {
  const snapshot = syncStops(site, plan.stops)
  const idx = addIndex(snapshot, place)
  plan.stops = snapshot.spots
  const added = !plan.days.some((day) => day.includes(idx))
  if (added) {
    plan.stops[idx - 2].added = true
    plan.days[1].splice(1, 0, idx)
  }
  return { idx, added }
}
export function insertion(s, plan, day, idx, home, position = 'auto') {
  const old = plan.days[day],
    p = s.spots[idx - 2]
  if (!p || old.includes(idx)) return null
  let best,
    bestCost = Infinity
  for (let pos = 0; pos <= old.length; pos++) {
    if (position !== 'auto' && pos !== Number(position)) continue
    const days = plan.days.map((row) => row.slice())
    days[day].splice(pos, 0, idx)
    const test = { ...plan, days }
    if (p.slot === 'dinner' && !day) test.dinner = idx
    const calc = schedule(s, test, home),
      rows = calc.days[day]
    const row = rows.find((r) => r.idx === idx)
    const penalty = rows.some((r, n) => r.meal && rows.slice(n + 1).some((q) => q.meal === r.meal))
      ? 500
      : 0
    const teaBeforeLunch =
      mealType(p) === 'snack' && rows.slice(pos + 2).some((r) => r.meal === 'lunch') && row.arrive >= 660
    const cost =
      calc.min +
      10000 * calc.warnings.length +
      penalty +
      (teaBeforeLunch ? 50 : 0) +
      (row.begin - row.arrive) +
      (row.meal ? Math.abs(row.begin - (row.meal === 'dinner' ? 1090 : 735)) * 0.25 : 0) +
      (s.imported && !day && pos > old.indexOf(1) && old.includes(1) ? 300 : 0)
    if (cost < bestCost) {
      bestCost = cost
      best = { days, dinner: test.dinner, calc, row }
    }
  }
  return best
}
export function rebuild(site, plan, origin) {
  const s = syncStops(site)
  const fixed = plan.manualDeparture || (!plan.version && plan.depart !== 540)
  const next = basePlan(s, origin, plan.date, fixed ? plan.depart : undefined)
  Object.assign(next, {
    origin: plan.origin,
    key: plan.key,
    booked: plan.booked,
    returnBy: plan.returnBy,
  })
  if (fixed) next.manualDeparture = true
  if (plan.manualSecond) {
    next.depart2 = plan.depart2
    next.manualSecond = true
  }
  // Preserve pinned or manually added places even across a directory update.
  const old = plan.stops || site.spots
  for (const [day, steps] of plan.days.entries())
    for (const n of steps) {
      const p = old[n - 2]
      if (n < 2 || !p || (!plan.locked.includes(n) && !p.custom && !p.added)) continue
      const idx = addIndex(s, p)
      if (!next.days[day].includes(idx)) {
        next.days[1 - day] = next.days[1 - day].filter((i) => i !== idx)
        if (mealType(p) === 'main') {
          const prior = schedule({ ...site, spots: old }, plan, origin).days[day].find(
            (r) => r.idx === n,
          )
          const replace = schedule(s, next, origin).days[day].find(
            (r) => r.meal === prior?.meal && r.meal && !next.locked.includes(r.idx),
          )
          if (replace) {
            next.days[day][next.days[day].indexOf(replace.idx)] = idx
            if (replace.meal === 'dinner') next.dinner = idx
          }
        }
        if (!next.days[day].includes(idx)) {
          const placement = insertion(s, next, day, idx, origin)
          next.days = placement.days
          next.dinner = placement.dinner
        }
      }
      if (p.added) s.spots[idx - 2].added = true
      if (plan.locked.includes(n) && !next.locked.includes(idx)) next.locked.push(idx)
    }
  next.stops = s.spots
  return withCoffee(s, next, origin)
}
export function eligibleReplacement(p, r, plan, day) {
  if (r.coffee) {
    const leave = r.arrive + (p.duration || 35)
    return (
      isBreak(p) &&
      !knownClosed(p, plan.date, day) &&
      compatibleHours(p, plan.date, day, r.arrive, leave) &&
      r.arrive >= (toMinutes(p.open) ?? 0) &&
      r.arrive + 10 <= (toMinutes(p.end) ?? 1440) &&
      leave <= (toMinutes(p.closes) ?? 1440)
    )
  }
  return (
    !r.meal ||
    (mealType(p) === 'main' &&
      !knownClosed(p, plan.date, day) &&
      mealWindow(p, r.meal, plan.date, day, r.arrive) != null)
  )
}
export function searchablePlaces(data, sites) {
  const places = data.poi.slice()
  const ids = new Set(places.map((p) => p.id))
  for (const s of sites) {
    if (s.ids?.some((id) => ids.has(id))) continue
    places.push({
      id: s.id,
      demo: s.demo,
      name: s.name,
      kind: 'view',
      lat: s.lat,
      lng: s.lng,
      address: s.address || s.region,
      url: s.url,
      activity: '途中停留',
      duration: 35,
    })
  }
  return places.map((p) => ({
    p,
    key: normalize(
      [
        p.name,
        p.address,
        p.cuisine,
        p.specialty,
        p.coffee ? '咖啡 カフェ coffee' : '',
        isBreak(p) ? '茶点' : '',
      ].join(' '),
    ),
  }))
}
export function lookup(catalog, raw, s) {
  const terms = raw.trim().split(/\s+/).map(normalize).filter(Boolean)
  if (!terms.length) return []
  const matches = catalog.filter(
    (x) =>
      terms.every((t) => x.key.includes(t)) &&
      (s.demo || !x.p.demo) &&
      x.p.id !== s.id &&
      !s.ids?.includes(x.p.id),
  )
  const rank = (p) =>
    Math.hypot(s.lat - p.lat, (s.lng - p.lng) * 0.8) +
    (terms.every((t) => normalize(p.name).includes(t)) ? 0 : 50)
  return matches
    .sort((a, b) => rank(a.p) - rank(b.p))
    .slice(0, 40)
    .map(({ p }) => ({ ...p, minutes: leg({ lat: s.lat, lng: s.lng, spots: [p] }, 1, 2).min }))
}
export function skillText(s, plan, home, calc, includeDetails = false) {
  const prompt =
    '请帮我检查「' +
    s.name +
    '」的两天一夜行程（' +
    plan.date +
    ' 出发），保持过夜地不变，检查车程、用餐、咖啡和晚间洗浴是否顺路。'

  const text = [
    prompt,
    s.demo ? '这是虚构地点的规划练习，请勿用于实际导航。' : '',
    home.name + '出发，第二天希望 ' + clock(plan.returnBy) + ' 前到家。',
  ]
  calc.days.forEach((rows, day) => {
    text.push(showDay(dayAfter(plan.date, day), true))
    for (const r of rows) {
      const p = r.idx === 0 ? home : r.idx === 1 ? s : s.spots[r.idx - 2]
      text.push(
        clock(r.arrive) +
          ' ' +
          p.name +
          (includeDetails ? ' (' + p.lat + ', ' + p.lng + ')' : '') +
          ' ' +
          r.note +
          (plan.locked.includes(r.idx) ? ' [锁定]' : '') +
          (includeDetails && p.custom && p.desc ? ' ' + p.desc : ''),
      )
    }
    if (!day && calc.supper) text.push(clock(calc.supper.time) + ' 晚餐 · ' + calc.supper.note)
  })
  return text.join('\n')
}
