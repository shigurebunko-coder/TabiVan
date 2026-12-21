// Hours imported from the directory are only hints. Keep split service windows
// separate so a lunch-only counter never silently becomes a dinner choice.
export const toMinutes = (value) => {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(value ?? '')
  return m && +m[2] < 60 ? +m[1] * 60 + +m[2] : null
}
export function mealType(p) {
  if (p.kind !== 'food') return ''
  if (p.meal) return p.meal
  if (
    /パティスリー|洋菓子|和菓子|ジェラート|ソフトクリーム|ケーキ|珈琲|ベーカリー|スイーツ|ドーナツ|甜品|西点/i.test(
      p.name,
    )
  )
    return 'snack'
  return 'main'
}
const cache = new Map()
function parse(text) {
  if (!cache.has(text)) {
    const spans = []
    for (const part of text.split(';')) {
      const m = /^([\da-f]{1,2}):(\d{4})-(\d{4})$/i.exec(part)
      if (!m) continue
      let start = toMinutes(m[2]),
        end = toMinutes(m[3])
      if (start == null || end == null || start === end) continue
      if (end < start) end += 1440
      spans.push({ mask: parseInt(m[1], 16), start, end })
    }
    cache.set(text, spans)
  }
  return cache.get(text)
}
export function mealWindow(p, slot, date, day = 0, arrival = 0) {
  const dinner = slot === 'dinner'
  const goal = dinner ? 1050 : 690
  const last = dinner ? 1215 : 840
  const begin = Math.max(goal, arrival, toMinutes(p.open) ?? 0)
  const end = toMinutes(p.end)
  const closes = toMinutes(p.closes) ?? Infinity
  const duration = p.duration || 60
  if (mealType(p) !== 'main' || (p.slot && p.slot !== slot)) return null
  const fits = (t) => t <= last && (end == null || t + 10 <= end) && t + duration <= closes
  if (!fits(begin)) return null
  if (p.hours && p.hours !== '24h') {
    const periods = parse(p.hours)
    const weekday = date ? (new Date(date + 'T00:00:00Z').getUTCDay() + day + 6) % 7 : undefined
    let first = Infinity
    for (const x of periods) {
      if (weekday != null && !(x.mask & (1 << weekday))) continue
      const start = Math.max(begin, x.start)
      if (fits(start) && start + duration <= x.end) first = Math.min(first, start)
    }
    if (periods.length) return first < Infinity ? first : null
  }
  // An unverified lunch may be suggested, but dinner needs positive evidence.
  if (dinner && end == null && p.hours !== '24h' && p.slot !== 'dinner') return null
  return begin
}
export const isBreak = (p) => mealType(p) === 'snack' && !p.skipBreak
export function breakTitle(p) {
  if (p.specialty) return p.specialty
  const type = p.cuisine || ''
  if (/紅茶|茶屋/.test(type)) return '茶馆小憩'
  if (p.coffee) {
    if (/珈琲|コーヒー|エスプレッソ/.test(type)) return '咖啡小憩'
    if (/喫茶/.test(type)) return '日式喫茶店'
    if (/甘味|和菓子|和カフェ/.test(type)) return '日式甘味咖啡馆'
    if (/パン|ベーカリー/.test(type)) return '烘焙咖啡馆'
    if (/菓子|ケーキ|パフェ|フルーツ|スイーツ|チョコ/.test(type)) return '甜品咖啡馆'
    return '咖啡馆小憩'
  }
  if (/和菓子|甘味|餅|大福|だんご/.test(type)) return '和菓子茶点'
  if (/ジェラート|アイス|ソフトクリーム/.test(type)) return '冰淇淋小憩'
  if (/パン|ベーカリー/.test(type)) return '烘焙点心'
  return '茶点休息'
}
export const mealTitle = (p) =>
  isBreak(p) ? breakTitle(p) : { main: '正餐', snack: '小吃', unknown: '餐饮待核实' }[mealType(p)]

// For non-restaurant stops use these inferred hours only to rule out
// incompatible automatic visits. Don't claim live availability.
export function compatibleHours(p, date, day, arrival, leave) {
  if (!p.hours || p.hours === '24h' || (p.verified && !isBreak(p))) return true
  const spans = parse(p.hours)
  const weekday = date ? (new Date(date + 'T00:00:00Z').getUTCDay() + day + 6) % 7 : undefined
  return (
    spans.length === 0 ||
    spans.some(
      (x) => (weekday == null || x.mask & (1 << weekday)) && x.start <= arrival && x.end >= leave,
    )
  )
}
