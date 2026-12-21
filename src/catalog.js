import { leg } from './planner.js'
import { mealType, isBreak } from './meals.js'
export const categories = {
  all: '全部',
  michi: '道之驿',
  rv: 'RV 车位',
  camp: '露营地',
  sa: 'SA/PA',
  other: '其他',
}
export const symbols = {
  michi: 'Milestone',
  rv: 'Van',
  camp: 'TentTree',
  sa: 'CircleParking',
  other: 'Moon',
}
export const prefectures =
  '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(
    ' ',
  )
const chars = {
  県: '县',
  総: '总',
  宮: '宫',
  島: '岛',
  馬: '马',
  葉: '叶',
  東: '东',
  長: '长',
  岡: '冈',
  愛: '爱',
  賀: '贺',
  庫: '库',
  鳥: '鸟',
  広: '广',
  徳: '德',
  児: '儿',
  沖: '冲',
  縄: '绳',
  浜: '滨',
  沢: '泽',
  駅: '驿',
  車: '车',
  湯: '汤',
  場: '场',
  館: '馆',
  戸: '户',
  関: '关',
  見: '见',
  風: '风',
  園: '园',
  観: '观',
  楽: '乐',
  桜: '樱',
  野: '野',
  裏: '里',
  温: '温',
  栄: '荣',
  塩: '盐',
  軽: '轻',
  磯: '矶',
  ヶ: '个',
  陸: '陆',
  釧: '钏',
  網: '网',
  帯: '带',
  奥: '奥',
  渓: '溪',
  倉: '仓',
  橋: '桥',
  門: '门',
  鹿: '鹿',
  嶋: '岛',
  須: '须',
  郷: '乡',
  飛: '飞',
  黒: '黑',
  森: '森',
  陽: '阳',
  豊: '丰',
  渋: '涩',
  神: '神',
  焼: '烧',
  鎌: '镰',
  紅: '红',
  頭: '头',
  霊: '灵',
  竜: '龙',
  龍: '龙',
  鉄: '铁',
  辺: '边',
  稲: '稻',
  銀: '银',
  雲: '云',
  根: '根',
  斎: '斋',
  気: '气',
  湾: '湾',
  宝: '宝',
  万: '万',
  農: '农',
  環: '环',
  遊: '游',
  峰: '峰',
  春: '春',
  無: '无',
  閉: '闭',
}
export const cn = (text) => Array.from(text, (c) => chars[c] || c).join('')
export const normalize = (text) =>
  cn(text.normalize('NFKC'))
    .toLowerCase()
    .replace(/道[の之]驿/g, '道驿')
    .replace(/[\s・·\-_/]/g, '')
export const overnightHint = (p) =>
  p.demo
    ? '虚构地点，仅用于体验规划功能，请勿前往。'
    : p.restricted
      ? '该地点有过夜限制，请先核实。'
      : ''
export const typeLabel = (s) => categories[s.category]
export const covers = ['lake', 'forest', 'hill', 'sea']
const identifier = /^[a-z][a-z0-9_-]{0,63}$/
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/
const invalid = (field) => {
  throw Error('请检查 ' + field)
}
function string(value, field, max = 120) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid(field)
  return value.trim()
}
function number(value, field, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) invalid(field)
  return value
}
function common(record, field) {
  if (!record || typeof record !== 'object') invalid(field)
  const item = {
    name: string(record.name, field + '.name'),
    lat: number(record.lat, field + '.lat', 20, 46),
    lng: number(record.lng, field + '.lng', 122, 154),
  }
  if (record.url) {
    const url = string(record.url, field + '.url', 1500)
    if (
      !/^https:\/\//i.test(url) ||
      !URL.canParse(url) ||
      new URL(url).username ||
      new URL(url).password
    )
      invalid(field + '.url')
    item.url = url
  }
  return item
}
function stop(q, field) {
  const point = common(q, field)
  if (!['view', 'food', 'bath', 'shop'].includes(q.kind)) invalid(field + '.kind')
  point.kind = q.kind
  for (const key of ['cuisine', 'activity', 'specialty', 'desc', 'address']) {
    if (q[key]) point[key] = string(q[key], field + '.' + key, 500)
  }
  for (const key of ['open', 'end', 'closes']) {
    if (!q[key]) continue
    if (!clock.test(q[key]) || typeof q[key] !== 'string') invalid(field + '.' + key)
    point[key] = q[key]
  }
  if (q.duration != null) point.duration = number(q.duration, field + '.duration', 5, 480)
  if (q.closedDays != null) {
    if (
      !Array.isArray(q.closedDays) ||
      !q.closedDays.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    )
      invalid(field + '.closedDays')
    point.closedDays = q.closedDays
  }
  if (q.kind === 'food') {
    if (q.meal != null && !['main', 'snack', 'unknown'].includes(q.meal)) invalid(field + '.meal')
    if (q.slot != null && !['lunch', 'dinner', 'coffee', 'snack'].includes(q.slot))
      invalid(field + '.slot')
    if (q.meal) point.meal = q.meal
    if (q.slot) point.slot = q.slot
    if (q.coffee === true) {
      point.coffee = true
      point.meal = 'snack'
    }
  }
  return point
}
// A strict allow-list keeps user-supplied JSON separate from runtime fields
// (event handlers, array indices and generated markup).
export function parseCatalog(raw) {
  if (!Array.isArray(raw?.sites) || !raw.sites.length || raw.sites.length > 10000)
    invalid('sites（1 至 10000 个地点）')
  const ids = new Set()
  const demo = raw.demo === true
  const sites = raw.sites.map((p, n) => {
    const field = 'sites[' + n + ']',
      item = common(p, field)
    if (typeof p.id !== 'string' || !identifier.test(p.id) || p.id === 'constructor' || ids.has(p.id))
      invalid(field + '.id（仅限小写英文开头的唯一标识）')
    ids.add(p.id)
    if (!Object.hasOwn(symbols, p.category)) invalid(field + '.category')
    if (!prefectures.includes(p.pref)) invalid(field + '.pref')
    const { id, category, pref } = p
    Object.assign(item, { id, category, pref, cover: p.cover || covers[n % 4], features: [], demo })
    if (!covers.includes(item.cover)) invalid(field + '.cover')
    if (p.address) item.address = string(p.address, field + '.address', 220)
    if (p.intro) item.intro = string(p.intro, field + '.intro', 1000)
    if (p.booking) item.booking = string(p.booking, field + '.booking', 500)
    if (p.price != null) item.price = number(p.price, field + '.price', 0, 10000000)
    if (p.restricted === true) item.restricted = true
    if (p.features != null) {
      if (!Array.isArray(p.features) || p.features.length > 25) invalid(field + '.features')
      item.features = p.features.map((v) => string(v, field + '.features', 24))
    }
    if (p.spots != null && (!Array.isArray(p.spots) || p.spots.length > 60))
      invalid(field + '.spots（最多 60 站）')
    item.spots = (p.spots || []).map((q, k) => stop(q, field + '.spots[' + k + ']'))
    return item
  })
  return { name: string(raw.name || '我的地点库', 'name', 60), demo, sites }
}

export function directory(items) {
  return items.map((item) => {
    const s = {
      ...item,
      imported: true,
      kind: 'base',
      region: cn(item.address || item.pref),
      checkin: '',
      checkout: '',
      nearMinutes: {},
    }
    s.booking ||= '请向场地核对过夜规定、开放时间和预约要求。'
    s.spots = item.spots.map((point, n) => {
      const p = { ...point, idx: n + 2, demo: s.demo, id: s.id + '-stop-' + n }
      p.minutes = leg({ lat: s.lat, lng: s.lng, spots: [p] }, 1, 2).min
      if (p.kind !== 'food' || mealType(p) === 'main')
        s.nearMinutes[p.kind] = Math.min(s.nearMinutes[p.kind] ?? Infinity, p.minutes)
      return p
    })
    s.searchName = normalize(s.name)
    s.direct = normalize([s.name, s.address, s.pref, s.region, typeLabel(s)].join(' '))
    s.index =
      s.direct +
      ' ' +
      normalize(
        [
          ...s.features,
          s.intro,
          ...s.spots.map((p) =>
            [p.name, p.desc, p.cuisine, p.specialty, isBreak(p) ? '咖啡 甜点 茶点' : ''].join(' '),
          ),
        ].join(' '),
      )
    return s
  })
}
export function hasTag(p, t) {
  if (p.features.includes(t)) return true
  return (
    (t === '卫生间' && p.features.includes('24h 卫生间')) ||
    (t === '自带温泉' && p.spots.some((q) => q.kind === 'bath' && q.minutes === 0)) ||
    (t === '温泉' && p.nearMinutes.bath <= 15) ||
    (t === '补给' && p.nearMinutes.shop <= 20) ||
    (t === '餐饮' && p.nearMinutes.food <= 20)
  )
}
export function matches(p, f, q) {
  return (
    (!f.category || f.category === 'all' || p.category === f.category) &&
    (!f.pref || f.pref === p.pref) &&
    (!f.time || p.travel.min <= f.time) &&
    (!f.cost || (p.price != null && p.price <= f.cost)) &&
    f.features.every((k) => hasTag(p, k)) &&
    q.every((k) => p.index.includes(k))
  )
}
export function alongRoute(s, home, pool) {
  const lon = 111.2 * Math.cos((s.lat * Math.PI) / 180)
  const x = (home.lng - s.lng) * lon,
    y = (home.lat - s.lat) * 111.2
  const length = Math.hypot(x, y)
  if (length < 35 || length > 430) return s
  const seen = new Set(s.spots.map((p) => p.name))
  const choices = []
  for (const p of pool) {
    if (p.demo !== s.demo || !isBreak(p) || seen.has(p.name)) continue
    const u = (p.lng - s.lng) * lon,
      v = (p.lat - s.lat) * 111.2
    const offset = Math.abs(x * v - y * u) / length,
      along = (x * u + y * v) / length
    if (offset > 7 || along < 20 || along > Math.min(140, length - 12)) continue
    choices.push({
      p,
      score: offset * 2 + Math.abs(along - Math.min(length / 2, 60)) * 0.1 + (p.coffee ? 0 : 7),
    })
  }
  if (!choices.length) return s
  const spots = s.spots.slice()
  for (const { p } of choices.sort((a, b) => a.score - b.score).slice(0, 4)) {
    const minutes = leg({ lat: s.lat, lng: s.lng, spots: [p] }, 1, 2).min
    spots.push({ ...p, idx: spots.length + 2, minutes, alongRoute: true })
  }
  return { ...s, spots }
}
