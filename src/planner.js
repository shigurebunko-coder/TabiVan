import { mealType, mealWindow, toMinutes, compatibleHours, isBreak, breakTitle } from './meals.js'
import { clock, origins } from './util.js'
// Site-local indices are stable across edits: 0 = origin, 1 = overnight site,
// 2+ = points in the original (unsorted) spots list. All times are local minutes.
const home = origins[0]
const at = (s, index, origin) => (index === 0 ? origin : index === 1 ? s : s.spots[index - 2])
const round = (km) => Math.round(km * 10) / 10
const next5 = (n) => Math.ceil(n / 5) * 5
const time = (value) => {
  const found = value?.match(/(\d{1,2}):(\d{2})/)
  return found ? Number(found[1]) * 60 + Number(found[2]) : null
}

export function leg(s, a, b, origin = home) {
  const A = at(s, a, origin),
    B = at(s, b, origin)
  if (a === b || (A.lat === B.lat && A.lng === B.lng)) return { min: 0, km: 0 }
  // Custom origins only invalidate the origin row and column.
  const fits = (p, i) => {
    if (i === 0 && origin.id !== s.matrix?.origin) return false
    const xy = s.matrix?.coords?.[i]
    return !xy || (xy[0] === p.lng && xy[1] === p.lat)
  }
  const seconds = s.matrix?.durations?.[a]?.[b],
    metres = s.matrix?.distances?.[a]?.[b]
  if (fits(A, a) && fits(B, b) && Number.isFinite(seconds) && Number.isFinite(metres)) {
    return { min: Math.ceil(seconds / 60), km: round(metres / 1000) }
  }
  const dx = (A.lng - B.lng) * Math.cos(((A.lat + B.lat) * Math.PI) / 360)
  const km = Math.hypot(A.lat - B.lat, dx) * 111.2 * 1.32
  if (s.imported === true && ((a === 1 && b > 1) || (b === 1 && a > 1))) {
    const minutes = (a === 1 ? B : A).minutes
    if (Number.isFinite(minutes) && minutes > 0) return { min: Math.ceil(minutes), km: round(km) }
  }
  // Model the first 15 km as city driving, then the remainder as highway.
  return { min: Math.ceil(Math.min(15, km) * 2 + Math.max(0, km - 15) * 0.9), km: round(km) }
}

// Score actual day segments. A sight can be a good fit on the way home even
// if its distance from the overnight site alone would have ruled it out.
export function knownClosed(p, date, day) {
  if (!date) return false
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + day)
  const iso = d.toISOString().slice(0, 10)
  if (p.closedDates?.some(([start, end]) => iso >= start && iso <= end)) return true
  if (p.closedDays?.includes(d.getUTCDay())) return true
  if (!p.closedRange) return false
  const [start, end] = p.closedRange,
    md = d.toISOString().slice(5, 10)
  return start > end ? md >= start || md <= end : md >= start && md <= end
}
// A short drive or a general "温泉" filter match does not establish that a
// facility belongs to the overnight site. Curated zero-minute walks do.
export function onSite(s, p) {
  if (!p) return false
  if (p.siteId) return p.siteId === s.id
  if (!s.imported && p.minutes === 0 && !p.custom) return true
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return false
  if (p.lat === s.lat && p.lng === s.lng) return true
  if (Math.hypot(p.lat - s.lat, p.lng - s.lng) >= 0.0015) return false
  const name = s.name?.normalize('NFKC').replace(/\s/g, '')
  return !!name && name.length >= 5 && p.name.normalize('NFKC').replace(/\s/g, '').includes(name)
}
export const usableBath = (p) => p.kind === 'bath' && !/足湯|足浴|足ゆ|足風呂|手湯/.test(p.name)
function nearbyPlan(s, origin, plan, fixedDeparture) {
  const { spots } = s,
    get = (i) => spots[i - 2],
    drive = (a, b) => leg(s, a, b, origin).min
  const homeLeg = drive(0, 1)
  const choices = []
  for (const [n, p] of spots.entries()) {
    const i = n + 2,
      away = drive(1, i),
      along = away + drive(i, 0) - homeLeg
    if (p.skipAuto || away > 48 || (away > 30 && along > 22)) continue
    choices.push({ i, away, along, score: away * 0.6 + along * 0.4 - (p.verified ? 22 : 0) })
  }
  choices.sort((a, b) => a.score - b.score)
  const options = (kind, limit, max, filter = () => true) =>
    choices
      .filter((x) => x.away <= max && get(x.i).kind === kind && filter(get(x.i)))
      .slice(0, limit)
      .map((x) => x.i)
  const meals = (slot, day) =>
    options(
      'food',
      slot === 'dinner' ? Infinity : 5,
      slot === 'dinner' ? 29 : 45,
      (p) => !knownClosed(p, plan.date, day) && mealWindow(p, slot, plan.date, day) != null,
    )
  const views = options('view', 5, 48),
    lunches = meals('lunch', 0),
    dinners = meals('dinner', 0)
  const here = (i) => onSite(s, get(i))
  const shops = options('shop', 2, 24),
    baths = options('bath', Infinity, 28, usableBath)
      .sort((a, b) => Number(here(b)) - Number(here(a)))
      .slice(0, 2)
  const breakAvailable = spots.some((p) => isBreak(p) && !p.skipAuto && !knownClosed(p, plan.date, 0))
  const nearby = (arr, anchor = 1) => arr.slice().sort((a, b) => drive(anchor, a) - drive(anchor, b))
  const durationOf = (i) => get(i).duration || { food: 60, view: 85, bath: 85, shop: 30 }[get(i).kind]
  const select = (day, stops, dinner, departure) => {
    const suggestion = { ...plan, dinner, days: day ? [[], stops] : [stops, []] }
    if (day) suggestion.depart2 = departure
    else suggestion.depart = departure
    const rows = schedule(s, suggestion, origin).days[day]
    let score = 0
    for (const r of rows) {
      score += r.min
      if (r.idx < 2) {
        if (r.warn && stops.some((i) => i >= 2)) return Infinity
        continue
      }
      const p = get(r.idx)
      if (p.kind !== 'food' && !compatibleHours(p, plan.date, day, r.begin, r.leave)) return Infinity
      if (p.kind === 'bath' || p.kind === 'shop') score += drive(1, r.idx) * 0.65
      if (r.warn || r.arrive > ({ view: 960, shop: 1110, bath: 1260 }[p.kind] ?? 1250)) return Infinity
      if (p.kind === 'bath') {
        if (r.leave > 1350) return Infinity
        if (r.begin < 1020) score += Math.min(45, (1020 - r.begin) * 0.35)
        if (dinner && stops.indexOf(r.idx) > stops.indexOf(dinner)) score -= 20
        if (here(r.idx)) score -= 35
      }
      if (p.kind === 'food') {
        if (r.meal !== (r.idx === dinner ? 'dinner' : 'lunch')) return Infinity
        score += Math.abs(r.begin - (r.meal === 'dinner' ? 1095 : 735)) * 0.14
        if (!p.hours && !p.end) score += 15
        if (r.idx === dinner && time(p.end) != null && time(p.end) - r.begin < 50) score += 30
        if (
          r.idx === dinner &&
          r.min === 0 &&
          rows.some((row) => row.idx >= 2 && get(row.idx).kind === 'shop')
        )
          score -= 14
      }
      score -= { view: 83, food: r.idx === dinner ? 108 : 90, shop: 40, bath: 67 }[p.kind]
      if (p.verified) score -= 19
      if (p.preferDay !== undefined && p.preferDay !== day) score += 20
      if (p.preferMeal && p.preferMeal !== r.meal) score += 15
      // At the overnight site leave a little time for parking. The coffee pass
      // can use a longer gap before dinner, but cannot move a meal past closing.
      const buffer = r.idx === dinner && here(dinner) ? (breakAvailable ? 65 : 20) : 10
      score += Math.max(0, r.begin - r.arrive - buffer) * 1.1
    }
    return score
  }
  let best = Infinity,
    bestTier = Infinity
  // Compact day trips start just before lunch. With little to do, eat before
  // leaving and spend the afternoon on the available visits instead.
  const directDeparture = Math.min(900, Math.max(540, Math.floor((1020 - homeLeg) / 15) * 15))
  plan.depart = directDeparture
  plan.depart2 = 600
  plan.days = [[1], []]
  if (homeLeg > 550) plan.depart = fixedDeparture ?? 540
  else {
    const siteDinners = dinners.filter(here)
    const lunchOptions = [
      ...lunches.filter((i) => !siteDinners.includes(i)).slice(0, 3),
      ...lunches.filter((i) => siteDinners.includes(i)),
      null,
    ]
    const outings = [[], ...views.slice(0, 4).map((i) => [i])]
    // Two short, neighbouring visits can share an afternoon. Keep enough
    // alternatives for tomorrow and don't fill an entire day with detours.
    if (views.length > 2)
      for (const a of views)
        for (const b of views) {
          if (
            a !== b &&
            drive(a, b) <= 14 &&
            durationOf(a) + durationOf(b) <= 130 &&
            (get(a).end || '24:00') <= (get(b).end || '24:00')
          )
            outings.push([a, b])
        }
    for (const lunch of lunchOptions)
      for (const visits of outings) {
        const before = [lunch, ...visits].filter(Boolean)
        const dinnerOptions = nearby(dinners.filter((i) => i !== lunch)).sort(
          (a, b) => Number(here(b)) - Number(here(a)),
        )
        for (const dinner of [...dinnerOptions, null]) {
          // Compare feasible dinners by location first, then optimise the day.
          const tier = !dinner ? 2 : here(dinner) ? 0 : 1
          if (tier > bestTier) continue
          const sameShop = lunch && shops.find((i) => drive(lunch, i) === 0)
          const shop = sameShop || nearby(shops, dinner || 1)[0]
          const errands = shop ? [[], [shop]] : [[]]
          for (const bath of baths) {
            errands.push([bath])
            if (shop) errands.push([bath, shop], [shop, bath])
          }
          const tryDay = (pre, after = []) => {
            const stops = [...pre, ...(dinner ? [dinner] : []), ...after, 1]
            const desired = lunch
              ? 740
              : visits.length
                ? 830
                : Math.min(dinner ? 1050 : 960, 1050 - pre.reduce((sum, i) => sum + durationOf(i), 0))
            const dep = Math.max(
              450,
              Math.min(dinner ? 1050 : 900, Math.floor((desired - drive(0, stops[0]) - 5) / 15) * 15),
            )
            const departures =
              fixedDeparture != null ? [fixedDeparture] : lunch && tier === 0 ? [dep, dep + 30] : [dep]
            for (const start of departures) {
              const cost = select(0, stops, dinner, start)
              if (!Number.isFinite(cost) || (tier === bestTier && cost >= best)) continue
              bestTier = tier
              best = cost
              plan.depart = start
              plan.days[0] = stops
              plan.dinner = dinner
            }
          }
          for (const extra of errands) {
            const pre =
              sameShop && extra.includes(shop)
                ? [lunch, shop, ...visits, ...extra.filter((i) => i !== shop)]
                : [...before, ...extra]
            tryDay(pre)
            if (dinner && baths.includes(extra.at(-1))) tryDay(pre.slice(0, -1), pre.slice(-1))
          }
        }
      }
  }
  const remaining = (i) =>
    !plan.days[0].some((chosen) => chosen === i || (chosen > 1 && get(chosen).name === get(i).name))
  const returnViews = views.filter(remaining)
  const returnMeals = meals('lunch', 1).filter(remaining)
  best = Infinity
  for (const v of [...returnViews, null])
    for (const lunch of [...returnMeals, null]) {
      const stops = [v, lunch].filter(Boolean)
      const dep = lunch
        ? Math.floor(
            (730 - drive(1, v || lunch) - (v ? durationOf(v) + drive(v, lunch) : 0) - 10) / 15,
          ) * 15
        : 600
      const depart2 = Math.max(525, Math.min(v ? 615 : 675, dep))
      const cost = select(1, stops, null, depart2)
      if (cost < best) {
        best = cost
        plan.days[1] = stops
        plan.depart2 = depart2
      }
    }
  return plan
}

export function basePlan(s, origin = home, date, fixedDeparture) {
  const plan = {
    id: s.id,
    version: 2,
    date,
    depart: 540,
    returnBy: 1080,
    days: [[], []],
    locked: [1],
    booked: false,
  }
  if (s.imported === true) return nearbyPlan(s, origin, plan, fixedDeparture)
  if (fixedDeparture != null) plan.depart = fixedDeparture
  const indices = (kind) => s.spots.flatMap((p, n) => (p.kind === kind ? [n + 2] : []))
  const views = indices('view'),
    food = indices('food').filter((i) => mealType(at(s, i)) === 'main')
  const [bath] = indices('bath'),
    [shop] = indices('shop')
  const travel = (a, b) => leg(s, a, b, origin).min
  const dinners = food.filter(
    (i) => !knownClosed(at(s, i), date, 0) && mealWindow(at(s, i), 'dinner', date) != null,
  )
  const detour = (i) => travel(bath ?? 1, i) + travel(i, 1)
  dinners.sort(
    (a, b) => Number(onSite(s, at(s, b))) - Number(onSite(s, at(s, a))) || detour(a) - detour(b),
  )
  let best = Infinity,
    bestTier = Infinity
  // The curated lists are small. Compare both full days together so the second
  // day's lunch and the route home count when choosing the first day's stops.
  for (const dinner of [...dinners, null]) {
    const tier = !dinner ? 2 : onSite(s, at(s, dinner)) ? 0 : 1
    if (tier >= bestTier) continue
    const lunches = food.filter((i) => i !== dinner)
    const evenings = dinner
      ? [
          [dinner, bath],
          [bath, dinner],
        ]
      : [[bath]]
    for (const v1 of views)
      for (const v2 of views) {
        if (v1 === v2) continue
        for (const f1 of lunches)
          for (const f2 of lunches) {
            if (f1 === f2 && lunches.length > 1) continue
            for (const morning of [true, false])
              for (const evening of evenings) {
                const first = morning ? [v1, f1] : [f1, v1]
                const days = [[...first, shop, 1, ...evening].filter(Boolean), [v2, f2]]
                const result = schedule(s, { ...plan, days, dinner }, origin)
                if (dinner && result.days[0].some((r) => r.warn)) continue
                const lunch = result.days[0].find((r) => r.idx === f1)
                const cost =
                  result.min +
                  result.warnings.length * 1000 +
                  Math.abs(lunch.arrive - 720) * 0.65 +
                  (v1 === views[0] ? 0 : 7) +
                  (dinner && evening[0] === bath ? 12 : 0)
                if (tier < bestTier || cost < best) {
                  best = cost
                  bestTier = tier
                  plan.dinner = dinner
                  plan.days = days
                }
              }
          }
      }
  }
  return plan
}

// Evaluate a single coffee break against the complete two-day trip, including
// edits and pinned visits. Never leave earlier or use a lunch slot to fit it.
export function withCoffee(s, plan, origin = home) {
  const result = { ...plan, packCoffee: false }
  const used = plan.days
    .flat()
    .filter((n) => n > 1)
    .map((n) => at(s, n))
  if (used.some(isBreak)) return result
  const before = schedule(s, result, origin)
  let best = Infinity,
    choice
  for (const [i, p] of s.spots.entries()) {
    if (
      !isBreak(p) ||
      p.skipAuto ||
      p.custom ||
      p.added ||
      (!p.coffee && !p.cuisine && !p.specialty) ||
      used.some((q) => q.name === p.name)
    )
      continue
    const idx = i + 2
    for (const [day, stops] of plan.days.entries()) {
      const previous = before.days[day]
      for (let pos = 0; pos <= stops.length; pos++) {
        if (!day && pos > stops.indexOf(1) && stops.includes(1)) break
        const prev = previous[pos],
          next = previous[pos + 1]
        if (!next || prev.leave > 1000) continue
        if (
          p.withVisit &&
          ![prev, next].some((r) => r.idx > 1 && at(s, r.idx).name.includes(p.withVisit))
        )
          continue
        if (p.alongRoute && !(day ? next.idx === 0 : prev.idx === 0)) continue
        const inMin = leg(s, prev.idx, idx, origin).min
        const added = inMin + leg(s, idx, next.idx, origin).min - next.min
        if (added > 24 || prev.leave + inMin > 1000) continue
        const days = plan.days.map((a) => a.slice())
        days[day].splice(pos, 0, idx)
        const after = schedule(s, { ...result, days }, origin)
        const rows = after.days[day],
          r = rows[pos + 1]
        if (r.warn || r.begin - r.arrive > 10 || r.begin < 540 || r.begin > 990 || r.leave > 1035)
          continue
        if (r.begin < 780 && r.begin > 675) continue
        if (rows.some((row) => row.warn) || rows.at(-1).arrive > (day ? plan.returnBy : 1260)) continue
        const meals = previous.filter((row) => row.meal)
        if (meals.some((m) => !rows.some((row) => row.idx === m.idx && row.meal === m.meal))) continue
        if (
          rows.some(
            (row) =>
              (row.meal === 'lunch' && row.begin > 810) || (row.meal === 'dinner' && row.begin > 1170),
          )
        )
          continue
        const gap = Math.min(
          ...rows
            .filter((row) => row.meal)
            .map((row) => Math.max(row.begin - r.leave, r.begin - row.leave)),
        )
        const timing = Math.min(Math.abs(r.begin - 900), Math.abs(r.begin - 615) + 25)
        const score =
          Math.max(0, added) * 1.6 +
          timing * 0.13 +
          Math.max(0, 30 - gap) * 0.6 -
          (/自家焙煎|ロースタリー|roastery/i.test(p.cuisine || p.name) ? 15 : 0) +
          (p.coffee ? 0 : 38) +
          (p.specialty ? -14 : 0) +
          (p.verified ? -8 : 0) +
          (!p.hours && !p.end ? 12 : 0)
        if (score < best) {
          best = score
          choice = days
        }
      }
    }
  }
  if (choice) result.days = choice
  else result.packCoffee = true
  return result
}
export function initial(s, origin = home, date) {
  return withCoffee(s, basePlan(s, origin, date), origin)
}

export function schedule(s, plan, origin = home) {
  const imported = s.imported === true
  const warnings = []
  let totalMin = 0,
    totalKm = 0
  const [open, close] = (s.checkin.match(/\d{1,2}:\d{2}/g) || []).map(time)
  const checkout = time(s.checkout) ?? 600
  const days = plan.days.map((stops, day) => {
    const start = day ? 1 : 0
    const startTime = day
      ? (plan.depart2 ?? (imported ? 540 : Math.min(540, checkout - 15)))
      : plan.depart
    const rows = [
      {
        idx: start,
        arrive: startTime,
        leave: startTime,
        min: 0,
        km: 0,
        note: day ? (imported ? '从泊点出发' : '收拾行李，退场出发') : '从' + origin.name + '出发',
        warn: '',
      },
    ]
    if (day && !imported && time(s.checkout) != null && startTime > checkout) {
      rows[0].warn = '已超过退场时间 ' + clock(checkout)
      warnings.push('第二天 · ' + s.name + ' · ' + rows[0].warn)
    }
    let checkedIn = false
    const path = stops.slice()
    if (day) path.push(0)
    else if (path.at(-1) !== 1) path.push(1)
    const shopDinner =
      !day &&
      !(
        path.includes(plan.dinner) ||
        path.slice(path.indexOf(1) + 1).some((idx) => mealType(at(s, idx)) === 'main')
      )
    for (const idx of path) {
      const prev = rows.at(-1)
      const { min, km } = leg(s, prev.idx, idx, origin)
      let arrive = next5(prev.leave + min + (imported && min && idx > 1 ? 5 : 0))
      const p = at(s, idx, origin)
      let note = '',
        warn = '',
        leave = arrive,
        begin = arrive,
        meal = ''
      if (idx === 0) {
        note = '返回' + origin.name
        if (arrive > plan.returnBy) warn = '比期望返家时间晚 ' + (arrive - plan.returnBy) + ' 分钟'
      } else if (idx === 1) {
        if (imported) {
          checkedIn = true
          note = ['michi', 'sa'].includes(s.category)
            ? '计划在此过夜，核对指定车位及现场规定'
            : '抵达泊点，核对现场规定及过夜条件'
          leave += 15
        } else if (!checkedIn && !day) {
          checkedIn = true
          leave = Math.max(arrive, open ?? arrive) + 25
          note = arrive < open ? '休息至 ' + clock(open) + ' 再办理入住' : '办理入住，安顿车辆'
          if (close != null && arrive + 10 > close)
            warn = '入住截止 ' + clock(close) + '，请提早抵达或联系营地'
        } else {
          note = '返回泊位，休息过夜'
        }
      } else {
        begin = Math.max(arrive, toMinutes(p.open) ?? 0)
        if (isBreak(p)) {
          leave = begin + (p.duration || 35)
          note = breakTitle(p) + ' · ' + (leave - begin) + ' 分钟'
          if (!p.verified && !p.custom) note += ' · 营业待确认'
          if (!compatibleHours(p, plan.date, day, begin, leave))
            warn = '茶点时段可能已打烊，请核对或换店'
        } else if (p.kind === 'food' && mealType(p) !== 'main') {
          note = '餐饮类型待核实'
          leave = begin + (p.duration || 35)
        } else if (p.kind === 'food' && (imported || p.custom)) {
          const dinner =
            p.slot === 'dinner' ||
            (!p.slot && ((!day && plan.dinner === idx) || checkedIn || arrive >= 960))
          meal = dinner ? 'dinner' : 'lunch'
          const opening = mealWindow(p, meal, plan.date, day, arrive)
          begin = opening ?? Math.max(begin, dinner ? 1050 : 690)
          if (opening == null) warn = '用餐时段不匹配，请换店或调整时间'
          note = dinner ? '晚餐' : '午餐'
          if (!p.verified && !p.custom) note += ' · 营业待确认'
          if (begin > arrive) note += ' · ' + clock(begin) + ' 用餐'
          leave = begin + (p.duration || 60)
        } else if (p.kind === 'food') {
          const dinner = (!day && idx === plan.dinner) || checkedIn || arrive >= 16 * 60
          meal = dinner ? 'dinner' : 'lunch'
          begin = Math.max(arrive, dinner ? 17 * 60 + 30 : 11 * 60 + 30)
          if (!imported && dinner && /おおぎや/.test(p.name)) begin = Math.max(begin, 1080)
          if (dinner) {
            const opening = mealWindow(p, meal, plan.date, day, begin)
            if (opening == null) warn = '用餐时段不匹配，请换店或调整时间'
            else begin = opening
          }
          // Keep spare time at the previous stop instead of waiting at a
          // closed restaurant. An edited departure from home stays fixed.
          if (
            rows.length > 1 &&
            begin > arrive &&
            !prev.warn &&
            !prev.coffee &&
            !['shop', 'bath'].includes(at(s, prev.idx)?.kind)
          ) {
            prev.leave += begin - arrive
            prev.note += '，' + clock(prev.leave) + ' 离开'
            arrive = begin
          }
          note = dinner ? '晚餐' : '午餐'
          if (begin > arrive) note += ' · ' + clock(begin) + ' 用餐'
          leave = begin + (p.duration || 60)
        } else if (p.kind === 'bath') {
          leave = begin + (p.duration || (imported ? 85 : 80))
          note = usableBath(p)
            ? (onSite(s, p) ? '泊点内' : '') +
              (begin >= 1020 ? '晚间' : '') +
              (/温泉|の湯|湯楽/.test(p.name) ||
              (!imported && onSite(s, p) && s.features?.includes('温泉'))
                ? '温泉'
                : '洗浴') +
              ' · ' +
              clock(begin) +
              '–' +
              clock(leave)
            : '足浴休息 · 不能代替洗澡'
        } else if (p.kind === 'shop') {
          note = shopDinner ? '采购晚餐和明早的补给' : '补给饮水和早餐'
          leave = begin + (p.duration || 30)
        } else {
          if (/筑波宇宙センター/.test(p.name)) begin = Math.max(begin, 600)
          note = begin > arrive ? clock(begin) + ' 开始参观' : p.activity || '散步观光'
          leave = begin + (p.duration || (/水族館|海浜公園|ワールドスクウェア/.test(p.name) ? 110 : 80))
        }
        if (meal === 'dinner') {
          note = (onSite(s, p) ? '泊点内晚餐' : '晚餐') + ' · ' + clock(begin) + '–' + clock(leave)
          if (p.end) note += ' · ' + p.end + ' 末单'
          if (imported && !p.verified && !p.custom) note += ' · 营业待确认'
        }
        if (knownClosed(p, plan.date, day)) warn = '按常规安排当日休息，请核实或换一站'
        const end = time(p.end)
        if (imported && p.kind !== 'food' && !compatibleHours(p, plan.date, day, begin, leave))
          warn = '时段可能不在营业范围，请核对'
        if (imported && end == null && begin >= 17 * 60 && (!p.hours || p.hoursVar))
          note += '，请确认营业时间'
        if (p.kind === 'shop' && begin > arrive) note += ' · ' + clock(begin) + ' 开始'
        if (p.closes && leave > time(p.closes)) warn = '预计停留超过关闭时间 ' + p.closes
        if (end != null && (p.kind === 'shop' ? leave : begin + 10) > end) {
          const label =
            p.kind === 'bath'
              ? '最晚入浴受理'
              : p.kind === 'food'
                ? '用餐截止'
                : p.kind === 'shop'
                  ? '闭店'
                  : '参观截止'
          warn = label + ' ' + clock(end) + '，建议提前或换一站'
        }
      }
      if (leave >= 1440 && (!warn || imported)) warn = '已跨到次日，请缩短行程'
      if (warn) warnings.push('第 ' + (day + 1) + ' 天 · ' + p.name + ' · ' + warn)
      rows.push({ idx, arrive, begin, leave, min, km, note, warn, meal, coffee: isBreak(p) })
      totalMin += min
      totalKm += km
    }
    return rows
  })
  const first = days[0],
    end = first.at(-1)
  // A self-catered meal takes place at the real overnight stop, without
  // claiming a particular restaurant is open or creating a fictitious pin.
  const supper = first.some((r) => r.meal === 'dinner')
    ? null
    : {
        time: Math.max(1080, end.leave),
        note: first.some((r) => r.idx > 1 && at(s, r.idx).kind === 'shop')
          ? '在泊点吃采购的便当'
          : '在泊点用自备餐食',
      }
  const bath = first.find((r) => r.idx > 1 && usableBath(at(s, r.idx)) && !r.warn)
  const facilities = s.features || [],
    bathNotes = []
  const onsiteBath = s.spots.find((p) => usableBath(p) && onSite(s, p))
  if (onsiteBath || facilities.includes('自带温泉')) {
    const used = bath && at(s, bath.idx) === onsiteBath
    const status = used
      ? '已安排洗浴'
      : onsiteBath && knownClosed(onsiteBath, plan.date, 0)
        ? '当日可能休息'
        : '请确认晚间入浴时间'
    bathNotes.push('泊点内有' + (onsiteBath?.name || '温泉') + '，' + status)
  }
  if (facilities.includes('淋浴')) {
    const showerAt = next5(Math.max(1140, supper ? supper.time + 60 : end.leave))
    const suggestion = !bath && showerAt < 1380 ? '，建议 ' + clock(showerAt) + ' 洗澡' : ''
    bathNotes.push((imported ? '泊点标注有淋浴' : '泊点内有淋浴') + suggestion + '，请确认晚间开放时间')
  } else if (!bathNotes.length && (!bath || bath.leave < 1020)) {
    bathNotes.push(bath ? '已安排白天洗浴，晚间淋浴待确认' : '晚间洗浴待确认，请核对淋浴或另选浴场')
  }
  if (bathNotes.length) {
    end.bathNote = bathNotes.join(' · ')
    end.note += ' · ' + end.bathNote
  }
  // A packed drink fits inside an existing visit. It has no fictitious POI,
  // extra drive or claim that a café is open at that stop.
  if (plan.packCoffee && !days.flat().some((r) => r.coffee)) {
    const view = days
      .flat()
      .find(
        (r) =>
          r.idx > 1 &&
          at(s, r.idx).kind === 'view' &&
          !r.warn &&
          r.leave - r.begin >= 45 &&
          r.leave <= 1050,
      )
    const stop = view || days[1][0]
    stop.packed = true
    stop.note += view ? ' · 留 20 分钟赏景，享用自备咖啡或茶点' : ' · 出发前在车内享用自备咖啡或茶点'
  }
  return { days, min: totalMin, km: round(totalKm), warnings, supper }
}
