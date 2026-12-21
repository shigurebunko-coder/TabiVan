import built from 'tabivan:catalog'
import { libraryUI, combineLibraries } from './library.js'
import { createVault, watchVault } from './sync.js'
import { sameSnapshot } from './reconcile.js'
import { cloudPanel } from './cloud-ui.js'
import { validTripData } from './transfer.js'
import { startOffline } from './offline.js'
import { icon as i } from './icons'
import { createMap } from './atlas'
import { minZoom, maxZoom, zoomStep } from './zoom.js'
import { leg, initial, schedule, withCoffee, onSite, usableBath } from './planner'
import {
  escape as esc,
  fmt,
  clock,
  duration,
  dayAfter,
  today,
  weekend,
  showDay,
  showPair,
  url,
  photo,
  origins,
  labels,
  icons,
  dateStr,
} from './util'
import {
  categories,
  symbols,
  prefectures,
  cn,
  normalize,
  overnightHint,
  typeLabel,
  directory,
  matches,
  alongRoute,
} from './catalog.js'
import { syncStops, addFromDetail, rebuild, eligibleReplacement } from './stops.js'
import { mealTitle, isBreak } from './meals.js'
import { stopEditor } from './editor.js'
const $ = (id) => document.getElementById(id)
const hosted = __TABIVAN_SYNC__
const scope =
  'tabivan-open:' + new URL('.', location.href).pathname + ':' + (hosted ? 'sync:' : 'local:')
const blank = () => ({ features: [], time: 0, cost: 0, category: 'all', pref: '' })
const pageSize = 24
let visible = pageSize,
  shown = [],
  routeOrigin,
  returning = false
const load = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(scope + k)) ?? d
  } catch {
    return d
  }
}
let warned = false
function store(k, v) {
  try {
    localStorage.setItem(scope + k, JSON.stringify(v))
    return true
  } catch {
    if (!warned) {
      warned = true
      toast('当前浏览器无法保存，请导出备份')
    }
    return false
  }
}
const extra = { sites: hosted ? [] : load('places', []) }
const all = directory(combineLibraries(built, extra).sites)
const index = new Map(all.map((p) => [p.id, p]))
const site = (id) => index.get(id)
const breakPool = all.flatMap((p) => p.spots).filter(isBreak)
const tripSite = (base) => alongRoute(base, home, breakPool)
let home = origins.find((o) => o.id === load('origin', null)) || origins[0]
let when = load('date', weekend())
if (when < today()) when = weekend()
let fav = load('favorites', []),
  trips = load('plans', []).filter((p) => site(p.id)),
  notes = load('notes', {})
let mode = 'explore',
  previous = 'explore',
  s,
  plan,
  calc,
  day = 0,
  kind = '',
  mobileMap = false,
  full = false
let query = '',
  sort = 0,
  filters = blank(),
  draft,
  focus = -1,
  showHome = false,
  savedScroll = 0
const sel = (flag) => (flag ? ' selected' : '')
const btn = (a, body, c = '', title = '') =>
  '<button type="button" data-act="' +
  esc(a) +
  '" class="' +
  c +
  '"' +
  (title ? ' aria-label="' + esc(title) + '" title="' + esc(title) + '"' : '') +
  '>' +
  body +
  '</button>'
const ib = (a, ico, title, c = '', size = 20) => btn(a, i(ico, size), 'icon-btn ' + c, title)
const link = (dst, title, c = '') =>
  !/^https?:\/\//i.test(dst)
    ? ''
    : '<a href="' +
      esc(dst) +
      '" target="_blank" rel="noopener noreferrer" class="' +
      c +
      '">' +
      title +
      ' ' +
      i('ExternalLink', 14) +
      '</a>'
const price = (p) =>
  p.price == null ? '' : '<span class="price">¥' + fmt(p.price) + '<small> / 晚</small></span>'
const glyph = (p) =>
  '<span class="kindmark ' + p.category + '">' + i(symbols[p.category], 24) + '</span>'
const pic = (p) => '<img class="scenic" src="' + photo(p.cover) + '" alt="" draggable="false">'
const heart = (p) =>
  ib(
    'fav:' + p.id,
    'Heart',
    (fav.includes(p.id) ? '取消收藏' : '收藏') + p.name,
    'heart' + sel(fav.includes(p.id)),
    19,
  )
const drive = (p) => leg(p, 0, 1, home)
const dist = (p) => {
  const a = drive(p)
  return (
    i('CarFront', 16) +
    home.name +
    '出发 <b>·</b> 约 ' +
    duration(a.min) +
    '<b>·</b>' +
    Math.round(a.km) +
    ' km'
  )
}
const feature = (f, c = '') =>
  '<span class="feat ' +
  c +
  '">' +
  i(Object.hasOwn(icons, f) ? icons[f] : 'Waves', 16) +
  esc(f) +
  '</span>'
const heartBadge = (p) =>
  '<span class="region">' + i('MapPin', 14) + esc(p.region) + (p.demo ? ' · 示例' : '') + '</span>'
const toggle = (list, x) => (list.includes(x) ? list.filter((k) => k !== x) : [...list, x])
const copy = (x) => JSON.parse(JSON.stringify(x))
let toastTimer
function toast(t) {
  $('toast').textContent = t
  $('toast').classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2900)
}
function dialog(title, body, foot = '') {
  const d = $('dialog')
  d.innerHTML =
    '<div class="d-head"><h2 id="dialog-title">' +
    title +
    '</h2>' +
    ib('close', 'X', '关闭') +
    '</div><div class="d-body">' +
    body +
    '</div>' +
    (foot ? '<div class="d-foot">' + foot + '</div>' : '')
  if (!d.open) d.showModal()
  const first = d.querySelector('.d-head button')
  if (first) first.focus({ preventScroll: true })
}
const close = () => $('dialog').close()
const library = libraryUI({ built, extra, hosted, btn, dialog, store })
const snapshot = () => ({ plans: trips, favorites: fav })
let vault,
  watch,
  stopOffline,
  rendered = copy(snapshot()),
  deferred = false,
  saveFailed = false
const panel = cloudPanel({
  hosted,
  btn,
  dialog,
  site,
  snapshot,
  toast,
  retry: () => watch?.verify(),
  reinstall: installOffline,
  merge(next) {
    const old = snapshot()
    trips = next.plans
    fav = next.favorites
    if (!persist()) {
      trips = old.plans
      fav = old.favorites
      return false
    }
    close()
    changeSection('trips')
    return true
  },
})
function installOffline() {
  stopOffline?.()
  stopOffline = startOffline(panel.cache)
}
function persist() {
  try {
    if (__TABIVAN_SYNC__) {
      if (!vault) throw Error()
      const merged = vault.edit(rendered, snapshot())
      if (!sameSnapshot(merged, snapshot())) {
        deferred = true
        queueMicrotask(flush)
      }
      if (merged.conflicts) toast('两台设备的修改已保留，请在我的行程中核对')
      watch.soon()
    } else if (!store('plans', trips) || !store('favorites', fav)) throw Error()
    rendered = copy(snapshot())
    saveFailed = false
    return true
  } catch {
    saveFailed = true
    panel.status('storage')
    toast('修改尚未保存，请及时导出备份')
    return false
  }
}
function flush() {
  if (
    !deferred ||
    !vault ||
    saveFailed ||
    picking ||
    ($('dialog').open && !$('dialog').querySelector('[data-state="count"]')) ||
    document.activeElement?.matches('input,textarea,select,[contenteditable]')
  )
    return
  deferred = false
  try {
    const next = vault.read().current
    if (sameSnapshot(rendered, next)) return
    trips = next.plans
    fav = next.favorites
    rendered = copy(next)
    if (mode === 'plan') {
      const updated = trips.find((p) => p.key === plan.key)
      if (!updated) {
        changeSection('trips')
        toast('另一台设备已删除此行程')
        panel.refresh()
        return
      }
      plan = updated
      s = syncStops(site(plan.id), plan.stops)
      home = origins.find((o) => o.id === plan.origin) || origins[0]
      when = plan.date
      focus = -1
    }
    paint(false)
    panel.refresh()
  } catch {
    panel.status('invalid')
  }
}
function onSync(_, conflicts) {
  deferred = true
  flush()
  if (conflicts) toast('已保留有冲突的修改，请查看我的行程')
}
$('dialog').addEventListener('close', flush)
document.addEventListener('focusout', () => {
  if (deferred) setTimeout(flush, 50)
})
if (__TABIVAN_SYNC__) {
  try {
    vault = createVault({
      storage: localStorage,
      validate: (data) => validTripData(data, site),
      changed: onSync,
    })
    const cached = vault.read().current
    trips = cached.plans
    fav = cached.favorites
    rendered = copy(cached)
  } catch {
    vault = null
    panel.status('storage')
  }
}
const map = createMap({
  onZoom: syncZoom,
  onGroup: group,
  origin: () => act('origin'),
  hover: (id) =>
    document
      .querySelectorAll('[data-card]')
      .forEach((e) => e.classList.toggle('emphasis', e.dataset.card === id)),
})
function zoomControls() {
  return (
    '<div class="paired">' +
    ib('plus', 'Plus', '放大地图', 'map-btn', 22) +
    '<input type="range" id="zoom-level" aria-label="地图缩放级别" title="拖动缩放地图" min="' +
    minZoom +
    '" max="' +
    maxZoom +
    '" step="' +
    zoomStep +
    '" value="' +
    map.level() +
    '">' +
    ib('minus', 'Minus', '缩小地图', 'map-btn', 22) +
    '</div>'
  )
}
function syncZoom(z) {
  const slider = $('zoom-level')
  if (!slider) return
  slider.value = z
  slider.previousElementSibling.disabled = z >= maxZoom
  slider.nextElementSibling.disabled = z <= minZoom
}
$('maptools').addEventListener('input', (e) => {
  if (e.target.id === 'zoom-level') map.zoomTo(e.target.valueAsNumber)
})
function group(ids) {
  const places = ids.map(site).filter(Boolean)
  dialog(
    '这里有 ' + places.length + ' 个地点',
    places
      .map((p) =>
        btn(
          'groupOpen:' + p.id,
          glyph(p) +
            '<span class="pinfo"><strong>' +
            esc(p.name) +
            '</strong><small>' +
            typeLabel(p) +
            ' · ' +
            esc(p.region) +
            '</small></span>' +
            i('ChevronRight', 16),
          'row',
        ),
      )
      .join(''),
  )
}
function header() {
  let section = mode === 'detail' ? previous : mode === 'plan' ? 'trips' : mode
  const links = [
    ['explore', 'Compass', '探索'],
    ['trips', 'Route', '我的行程'],
    ['favs', 'Heart', '收藏夹'],
  ]
  const nav = ([a, b, c], mobile = false) =>
    btn(a, i(b, 19) + c, 'navitem' + sel(mobile && mobileMap ? a === 'mobile' : a === section))
  $('top').innerHTML =
    btn('explore', '<img src="assets/mark.svg" alt=""><strong>泊野</strong><b>TabiVan</b>', 'logo') +
    '<nav aria-label="主导航">' +
    links.map((x) => nav(x)).join('') +
    '</nav><div class="hdr-right">' +
    btn('date', i('CalendarDays', 18) + showPair(when) + i('ChevronDown', 15), 'date-btn') +
    btn('profile', '<img src="assets/avatar.svg" alt="">', 'avatar', '我的偏好与数据') +
    '</div>'
  const mapTab = [
    'mobile',
    mobileMap ? 'List' : 'Map',
    mobileMap ? (mode === 'plan' ? '看行程' : mode === 'detail' ? '看详情' : '看列表') : '看地图',
  ]
  $('bottom').innerHTML = [links[0], mapTab, ...links.slice(1)].map((x) => nav(x, true)).join('')
}
function mapButtons() {
  const explore = ['explore', 'favs', 'trips'].includes(mode)
  const controls = explore
    ? btn(
        'origin',
        i('MapPin', 18) +
          '<span>从 <strong>' +
          home.name +
          '</strong> 出发</span>' +
          i('ChevronDown', 15),
        'map-floating',
      )
    : btn(
        mode === 'detail' ? 'near' : 'focusMap',
        i(mode === 'plan' ? 'Route' : 'Layers', 18) +
          (mode === 'plan' ? (showHome ? '查看周边' : '查看全程') : '周边图层') +
          i('ChevronDown', 14),
        'map-floating',
      )
  $('maptools').innerHTML =
    controls +
    '<div class="map-right">' +
    ib('full', full ? 'List' : 'Map', '切换全屏地图', 'map-btn desktop', 20) +
    ib('layers', 'Layers', '地图图层', 'map-btn', 20) +
    (explore ? btn('national', '全国', 'map-btn country', '显示日本全国') : '') +
    '</div><div class="map-zoom">' +
    ib('fit', 'LocateFixed', '回到当前范围', 'map-btn') +
    zoomControls() +
    '</div>' +
    (mode === 'plan' ? '<div class="route-key"><em></em>示意连线</div>' : '')
  syncZoom(map.level())
}
const narrow = matchMedia('(max-width:720px)')
function chrome() {
  // Keep the same view when the sidebar crosses the mobile breakpoint.
  const mapOnly = mobileMap || full
  mobileMap = mapOnly && narrow.matches
  full = mapOnly && !narrow.matches
  document.body.className = [
    mode,
    mobileMap ? 'maponly' : '',
    full ? 'full' : '',
    picking ? 'picking' : '',
  ].join(' ')
  if (picking) return
  header()
  mapButtons()
}
narrow.addEventListener('change', () => chrome())
const sortNames = ['综合推荐', '车程最短', '价格最低']
const tags = [
  '温泉',
  '餐饮',
  '补给',
  '淋浴',
  '电源',
  '宠物友好',
  '卫生间',
  '24h 卫生间',
  '自带温泉',
  '湖景',
  '海景',
  '山景',
  'Wi-Fi',
]
function results(f = filters) {
  const q = query.trim().split(/\s+/).map(normalize).filter(Boolean)
  if (routeOrigin !== home.id) {
    for (const p of all) {
      p.travel = drive(p)
      const near = p.nearMinutes || {}
      const ease =
        (near.bath <= 15 || p.features.includes('淋浴') ? 9 : 0) +
        (near.shop <= 20 ? 5 : 0) +
        (near.food <= 25 ? 5 : 0)
      p.score =
        p.travel.min - ease + (p.restricted || p.excluded ? 10000 : 0) + (p.category === 'sa' ? 17 : 0)
    }
    routeOrigin = home.id
  }
  let rs = all.filter((p) => (mode !== 'favs' || fav.includes(p.id)) && matches(p, f, q))
  if (q.length === 1 && q[0] === '道驿') rs = rs.filter((p) => p.category === 'michi')
  const direct = q.length ? rs.filter((p) => q.every((k) => p.direct.includes(k))) : []
  if (direct.length) rs = direct
  if (sort === 1) rs.sort((a, b) => a.travel.min - b.travel.min || a.travel.km - b.travel.km)
  else if (sort === 2)
    rs.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.travel.min - b.travel.min)
  else {
    const byScore = (a, b) => a.score - b.score
    if (q.length) {
      const queryName = q.join('')
      const match = (p) =>
        Number(p.searchName === queryName || p.searchName.replace(/^道驿/, '') === queryName)
      rs.sort((a, b) => match(b) - match(a) || byScore(a, b))
    } else rs.sort((a, b) => Number(a.demo) - Number(b.demo) || byScore(a, b))
  }
  return rs
}
function card(p) {
  const minutes = p.nearMinutes.bath
  const badges = []
  if (minutes != null)
    badges.push(
      '<span class="feat bath">' +
        i('Hot', 17) +
        (minutes ? '洗浴 ' + minutes + ' 分钟' : '场内洗浴') +
        '</span>',
    )
  for (const f of p.features) {
    if (!['温泉', '自带温泉'].includes(f)) badges.push(feature(f))
  }
  return (
    '<article class="place" data-card="' +
    p.id +
    '"><button class="card-main" data-act="open:' +
    p.id +
    '"><div class="photobox">' +
    pic(p) +
    heartBadge(p) +
    '</div><div class="card-text"><div class="title-row"><h2>' +
    esc(p.name) +
    '</h2>' +
    price(p) +
    '</div><div class="metadata"><span>' +
    dist(p) +
    '</span></div><div class="facets">' +
    badges.slice(0, 3).join('') +
    '<span class="peek">看周边' +
    i('ChevronRight', 14) +
    '</span></div></div></button>' +
    heart(p) +
    '</article>'
  )
}
function empty(ico, title, desc, action) {
  return (
    '<div class="empty">' + i(ico, 38) + '<h2>' + title + '</h2><p>' + desc + '</p>' + action + '</div>'
  )
}
function more() {
  const start = visible
  visible += pageSize
  $('more').remove()
  $('scroll').insertAdjacentHTML('beforeend', shown.slice(start, visible).map(card).join('') + listEnd())
}
function listEnd() {
  return visible < shown.length
    ? '<div id="more">' + btn('more', '显示更多地点' + i('ChevronDown', 16), 'subbtn wide') + '</div>'
    : '<div class="endnote">车程与费用均为估算，出发前请核对现场规定。</div>'
}
function resultList(reset = true) {
  if (reset && !returning) visible = pageSize
  const list = (shown = results())
  const title =
    mode === 'favs'
      ? '收藏的泊点'
      : filters.category === 'all'
        ? '车中泊地点'
        : filters.category === 'other'
          ? '其他车泊点'
          : categories[filters.category]
  $('result-num').innerHTML =
    title +
    ' <small>' +
    fmt(list.length) +
    '</small>' +
    btn('library', i('BookOpen', 14) + '地点库', 'library-link')
  $('scroll').innerHTML = list.length
    ? list.slice(0, visible).map(card).join('') + listEnd()
    : !fav.length && mode === 'favs'
      ? empty(
          'Heart',
          '还没有收藏',
          '点一下地点卡片上的爱心，留给下个周末。',
          btn('explore', '探索泊点', 'primary'),
        )
      : empty(
          'Search',
          '没找到合适的地点',
          '试试更短的关键词或放宽筛选条件。',
          btn('reset', '清除搜索和筛选', 'primary'),
        )
  if (reset) $('scroll').scrollTop = 0
  const localView = mode === 'explore' && !query.trim() && !filters.pref && list.length > 50
  map.show({ mode, home, all: list, localView, onPin: (id) => act('open:' + id) }, reset)
}
const typeTabs = (f) =>
  '<div class="categories" aria-label="泊点类型">' +
  Object.entries(categories)
    .map(([k, v]) => btn('cat:' + k, v, 'category' + sel(k === f.category)))
    .join('') +
  '</div>'
function renderList(reset = true) {
  const count = filters.features.length + !!filters.time + !!filters.cost
  const provinces =
    '<label class="chip province' +
    sel(filters.pref) +
    '">' +
    i('MapPin', 15) +
    '<span>' +
    cn(filters.pref || '全日本') +
    '</span>' +
    i('ChevronDown', 12) +
    '<select id="pref" aria-label="按都道府县筛选"><option value="">全日本</option>' +
    prefectures
      .filter((pref) => all.some((s) => s.pref === pref))
      .map((p) => '<option value="' + p + '"' + sel(p === filters.pref) + '>' + cn(p) + '</option>')
      .join('') +
    '</select></label>'
  $('tools').innerHTML =
    '<div class="search"><label for="query">' +
    i('Search', 20) +
    '<span class="search-title">搜索</span><input type="search" placeholder="地区、泊点、温泉或景点" aria-label="搜索地区、泊点、温泉或景点" id="query" enterkeyhint="search" value="' +
    esc(query) +
    '"></label>' +
    btn(
      'filters',
      i('SlidersHorizontal', 19) + (count ? '<sup>' + count + '</sup>' : ''),
      'filters-btn' + sel(count),
      '筛选',
    ) +
    '</div>' +
    typeTabs(filters) +
    '<div class="chips quick">' +
    provinces +
    ['温泉', '补给', '电源']
      .map((t) => btn('tag:' + t, i(icons[t], 16) + t, 'chip' + sel(filters.features.includes(t))))
      .join('') +
    '</div><div class="result-head"><h1 id="result-num"></h1>' +
    btn('sort', i('ArrowUpDown', 15) + sortNames[sort] + i('ChevronDown', 14), 'sort') +
    '</div>'
  $('pref').onchange = (e) => {
    filters.pref = e.target.value
    paint()
  }
  $('query').oninput = (e) => {
    query = e.target.value
    resultList()
  }
  resultList(reset)
}
function changeSection(dest) {
  mode = dest
  query = ''
  filters = blank()
  kind = ''
  focus = -1
  full = false
  mobileMap = false
  paint()
}
function point(k) {
  return k === 0 ? { ...home, kind: 'home' } : k === 1 ? s : s.spots[k - 2]
}
function pointArr() {
  return s.spots
    .filter((p) => !kind || p.kind === kind)
    .sort((a, b) => Number(!!b.verified) - Number(!!a.verified) || a.minutes - b.minutes)
}
function pointMap(reset = true) {
  map.show(
    {
      mode,
      home,
      all: [s],
      selected: s.id,
      onPin: () => {
        mobileMap = false
        full = false
        chrome()
        $('scroll').scrollTop = 0
      },
      points: pointArr().map((p) => ({
        ...p,
        active: focus === p.idx,
        ico: isBreak(p) ? 'Coffee' : icons[p.kind],
        act: () => poi(p.idx),
      })),
    },
    reset,
  )
}
function poiRow(p, action = 'poi:' + p.idx, tail = i('ChevronRight', 17)) {
  return btn(
    action,
    '<span class="picon ' +
      p.kind +
      '">' +
      i(isBreak(p) ? 'Coffee' : icons[p.kind], 19) +
      '</span><span class="pinfo"><strong>' +
      esc(p.name) +
      '</strong><small>' +
      esc(mealTitle(p) || labels[p.kind]) +
      ' · ' +
      (p.minutes ? '距泊点约 ' + p.minutes + ' 分钟' : '就在泊点旁') +
      (p.end ? ' · ' + esc(p.end.replace(/^24:/, '次日 00:')) + ' 截止' : '') +
      '</small></span>' +
      tail,
    'row poirow',
  )
}
const backBar = (a, title, end = '') =>
  '<div class="backbar">' + btn(a, i('ChevronLeft', 21) + title, 'back') + end + '</div>'
function rule(p) {
  const warning = overnightHint(p)
  return (
    '<div class="rule"><b>' +
    i('Moon', 16) +
    '过夜安排</b>' +
    (warning ? '<p class="red">' + i('TriangleAlert', 16) + ' ' + esc(warning) + '</p>' : '') +
    '<p>' +
    esc(p.booking) +
    '</p>' +
    (p.url && !p.demo ? link(p.url, '查看场地资料') : '') +
    '</div>'
  )
}
function introduction(p) {
  return (
    '<div class="cover photobox">' +
    pic(p) +
    heartBadge(p) +
    '</div><div class="dintro"><div class="title-row"><h1>' +
    esc(p.name) +
    '</h1>' +
    price(p) +
    '</div>' +
    '<div class="sub">' +
    typeLabel(p) +
    ' · ' +
    esc(p.address || p.pref) +
    '</div><div class="metadata"><span>' +
    dist(p) +
    '</span>' +
    link(url(p), '地图导航') +
    '</div>' +
    (p.intro ? '<p>' + esc(p.intro) + '</p>' : '') +
    '<div class="facets">' +
    p.features.map((f) => feature(f)).join('') +
    '</div>' +
    rule(p)
  )
}
function detail(reset = true) {
  const backText = { favs: '返回收藏', trips: '返回我的行程', explore: '返回探索' }[previous]
  $('tools').innerHTML = backBar(
    'back',
    backText,
    ib('note', 'PenLine', '私人笔记') +
      ib(
        'fav:' + s.id,
        'Heart',
        fav.includes(s.id) ? '取消收藏泊点' : '收藏泊点',
        'flat-heart' + sel(fav.includes(s.id)),
      ),
  )
  $('scroll').innerHTML =
    introduction(s) +
    (notes[s.id] ? btn('note', i('PenLine', 15) + esc(notes[s.id]), 'note') : '') +
    '</div><div class="nearby"><h2>附近有什么</h2><p class="fine">自动规划会按用餐时间、停留时长和绕路距离选站。想去的地方也可以自己加入行程。</p><div class="chips">' +
    ['', 'view', 'food', 'bath', 'shop']
      .map((k) => btn('ptype:' + k, labels[k] || '全部', 'chip' + sel(kind === k)))
      .join('') +
    '</div>' +
    (pointArr()
      .map((p) => poiRow(p))
      .join('') || '<p class="fine">附近暂无这类资料，仍可安排过夜和返程。</p>') +
    '</div>'
  $('dock').innerHTML = btn(
    'make',
    i('Route', 20) +
      (trips.some((t) => t.id === s.id && t.date === when && t.origin === home.id)
        ? '查看这次行程'
        : '安排两天一夜') +
      i('ArrowRight', 19),
    'primary wide',
  )
  pointMap(reset)
}
function tonight() {
  const rows = calc.days[0]
  const items = rows.filter((r) => r.meal === 'dinner' || (r.idx > 1 && usableBath(point(r.idx))))
  const lines = items.map(
    (r) =>
      '<p><b>' +
      esc(point(r.idx).name) +
      '</b><br>' +
      esc(r.note) +
      (r.warn ? '<br><span class="red">' + esc(r.warn) + '</span>' : '') +
      '</p>',
  )
  if (calc.supper)
    lines.push('<p>晚餐 · ' + clock(calc.supper.time) + ' ' + esc(calc.supper.note) + '</p>')
  if (rows.at(-1).bathNote) lines.push('<p>' + esc(rows.at(-1).bathNote) + '</p>')
  return '<h3>晚餐与洗浴</h3>' + lines.join('')
}
function poi(idx) {
  const p = point(idx)
  focus = idx
  map.selectPoint(idx)
  let foot = ''
  if (mode === 'detail')
    foot = btn('with:' + idx, i('CalendarPlus', 18) + '加入两天一夜行程', 'primary wide')
  else if (idx >= 2) {
    const isLocked = plan.locked.includes(idx)
    foot =
      btn(
        'lock:' + idx,
        i(isLocked ? 'LockKeyholeOpen' : 'LockKeyhole', 17) + (isLocked ? '解锁' : '锁定'),
        'subbtn',
      ) +
      (isLocked
        ? ''
        : btn('swap:' + idx, '换一站', 'subbtn') + btn('remove:' + idx, '移除', 'subbtn red'))
    if (!isLocked && plan.days[day].length > 1) foot += btn('moves:' + idx, '调顺序', 'subbtn')
  }
  const row = mode === 'plan' && calc.days[day].find((r) => r.idx === idx)
  const timing =
    mode === 'plan' && idx === 1
      ? tonight()
      : row && (row.meal || p.kind === 'bath')
        ? '<p><b>' + esc(row.note) + '</b></p>'
        : ''
  dialog(
    esc(mealTitle(p) || labels[p.kind]) + '详情',
    '<h3>' +
      esc(p.name) +
      '</h3><p>' +
      esc(p.desc || p.intro || p.jp || p.address) +
      '</p>' +
      timing +
      (p.hoursNote ? '<p class="soft">' + esc(p.hoursNote) + '</p>' : '') +
      (p.cuisine ? '<p class="soft">' + esc(p.cuisine) + '</p>' : '') +
      (p.minutes != null
        ? '<p class="soft">' +
          (onSite(s, p) ? '泊点内' : p.minutes ? '泊点出发约 ' + p.minutes + ' 分钟' : '就在泊点附近') +
          (p.end ? ' · 参考截止 ' + esc(p.end) : '') +
          '</p>'
        : '') +
      '<div class="linkrow">' +
      link(url(p), '打开导航') +
      (p.url && !p.demo ? link(p.url, '查看来源') : '') +
      '</div>' +
      btn('show:' + idx, i('MapPin', 16) + '在泊野地图上看', 'row') +
      '<p class="fine">' +
      (p.demo ? '虚构地点，仅作演示。' : '导航前请核对地点名称和入口位置。') +
      '</p>',
    foot,
  )
}
let picking, proposed
function pickPoint(point, done) {
  const old = { mobileMap, full }
  picking = (xy) => {
    map.finishPick()
    picking = null
    mobileMap = old.mobileMap
    full = old.full
    chrome()
    pinPath(true)
    done(xy)
  }
  mobileMap = window.innerWidth <= 720
  full = !mobileMap
  chrome()
  $('maptools').innerHTML =
    btn('cancelPick', i('ChevronLeft', 18) + '取消选点', 'map-floating') +
    '<div class="map-zoom">' +
    zoomControls() +
    '</div>' +
    '<div class="crosshair">' +
    i('LocateFixed', 36) +
    '</div><div class="pick-foot"><b>点地图选位置，或拖动地图对准十字</b>' +
    btn('useCenter', i('MapPin', 17) + '使用中心位置', 'primary') +
    '</div>'
  map.beginPick(point, (xy) => picking?.(xy))
}
const editStops = stopEditor({
  current: () => ({ s, day, plan, home, calc, all }),
  dialog,
  close,
  btn,
  i,
  poiRow,
  toast,
  pick: pickPoint,
  apply: (c) => {
    s = { ...s, spots: c.spots }
    plan.stops = c.spots
    plan.days = c.days
    plan.dinner = c.dinner
    focus = c.idx
    update('已加入行程，车程和地图已更新', true)
  },
})
function previewRebuild(onlyCoffee = false) {
  const base = tripSite(onlyCoffee ? s : site(plan.id))
  proposed = onlyCoffee
    ? withCoffee(base, { ...plan, stops: base.spots }, home)
    : rebuild(base, plan, home)
  const proposedSite = { ...site(plan.id), spots: proposed.stops }
  const next = schedule(proposedSite, proposed, home)
  const summary = next.days
    .map((rows, d) => {
      const visits = rows
        .map((r) => {
          const p = r.idx === 0 ? home : r.idx === 1 ? proposedSite : proposed.stops[r.idx - 2]
          return (
            '<div class="compare-row' +
            (r.coffee || r.packed ? ' coffee-row' : '') +
            '"><time>' +
            clock(r.arrive) +
            '</time><div><b>' +
            esc(p.name) +
            '</b><small>' +
            esc(r.note) +
            '</small>' +
            (r.warn ? '<small class="red">' + esc(r.warn) + '</small>' : '') +
            '</div></div>'
          )
        })
        .join('')
      const supper =
        !d && next.supper
          ? '<div class="compare-row"><time>' +
            clock(next.supper.time) +
            '</time><div><b>晚餐</b><small>' +
            next.supper.note +
            '</small></div></div>'
          : ''
      return (
        '<h3>第' +
        (d ? '二' : '一') +
        '天 · ' +
        showDay(dayAfter(proposed.date, d), true) +
        '</h3>' +
        visits +
        supper
      )
    })
    .join('')
  const comparison = onlyCoffee
    ? proposed.packCoffee
      ? '没找到时间合适的顺路店铺，已预留自备咖啡或茶点的时间。'
      : '保留原有站点和出发时间，' +
        (next.min > calc.min ? '预计多开 ' + duration(next.min - calc.min) + '。' : '车程基本不变。')
    : esc(s.name) +
      ' · ' +
      (plan.depart === proposed.depart
        ? '仍按 ' + clock(plan.depart)
        : clock(plan.depart) + ' → ' + clock(proposed.depart)) +
      ' 出发'
  dialog(
    onlyCoffee ? '加一站咖啡 · 预览' : '重新规划预览',
    '<p class="comparison">' +
      comparison +
      '</p>' +
      summary +
      '<p class="fine">采用后可从行程选项恢复上一版。时间为估算，请核对营业与停车。</p>',
    btn('close', '保留原方案', 'subbtn') + btn('acceptPlan', '采用新方案', 'primary grow'),
  )
}
function swapVersion(next) {
  const { previousVersion, ...before } = plan
  plan = { ...next, previousVersion: before }
  s = syncStops(site(plan.id), plan.stops)
  plan.stops = s.spots
  day = 0
  focus = -1
  update('行程已更新，可在选项里恢复上一版', true)
}
function dayPick() {
  return (
    '<div class="daybar">' +
    [0, 1]
      .map((d) =>
        btn(
          'day:' + d,
          '第' + (d ? '二' : '一') + '天 <span>' + showDay(dayAfter(plan.date, d), true) + '</span>',
          'day' + sel(day === d),
        ),
      )
      .join('') +
    '</div>'
  )
}
function pinPath(reset = true) {
  const rows = calc.days[day],
    points = [],
    route = []
  const allPoints = rows.map((e) => point(e.idx))
  for (let n = 0; n < rows.length; n++) {
    const r = rows[n],
      p = allPoints[n]
    if (r.idx > 1) points.push({ ...p, num: n, active: focus === r.idx, act: () => poi(r.idx) })
    if (!n) continue
    const prev = rows[n - 1].idx
    if ((!prev || !r.idx) && !showHome) continue
    route.push({ path: [point(prev), p].map((x) => [x.lat, x.lng]), day, estimate: true })
  }
  if (showHome) points.push({ ...home, kind: 'home', boundsOnly: true })
  map.show({ mode, route, home, all: [s], selected: s.id, onPin: () => poi(1), points }, reset)
}
function itinerary(reset) {
  calc = schedule(s, plan, home)
  const rows = calc.days[day]
  $('tools').innerHTML =
    backBar('trips', '我的行程', ib('planmenu', 'Ellipsis', '行程选项')) +
    '<div class="planhead"><h1>' +
    esc(s.name) +
    '</h1><div class="between"><p>' +
    home.name +
    '往返 · ' +
    Math.round(calc.km) +
    ' km · 约' +
    duration(calc.min) +
    '</p>' +
    btn('time', i('Clock3', 15) + '调整时间', 'linkbtn') +
    '</div></div>' +
    dayPick()
  const reminder =
    calc.supper && !day
      ? '<div class="meal-note"><time>' +
        clock(calc.supper.time) +
        '</time><span class="picon food">' +
        i('Utensils', 16) +
        '</span>' +
        btn(
          'add',
          '<strong>晚餐 · ' + calc.supper.note + '</strong><small>未安排晚间餐厅，点此添加</small>',
          'stopname',
        ) +
        '</div>'
      : ''
  const coffee = calc.days.flat().some((r) => r.coffee || r.packed)
    ? ''
    : btn(
        'coffee',
        i('Coffee', 16) + '加一站特色咖啡或茶点' + i('ChevronRight', 14),
        'rebuild legacy coffee-add',
      )
  const proposal = btn(
    'rebuild',
    i('RefreshCw', 16) + (plan.version ? '重新规划' : '旧版行程 · 预览重新规划') + i('ChevronRight', 14),
    'rebuild' + (plan.version ? '' : ' legacy'),
  )
  $('scroll').innerHTML =
    (!plan.version ? proposal : '') +
    coffee +
    btn(
      'booking',
      i(plan.booked ? 'CircleCheck' : 'CalendarClock', 17) +
        (plan.booked ? '已核对过夜安排' : '过夜安排待核对') +
        '<span>' +
        (s.demo ? '虚构示例' : '场地规定') +
        '</span>' +
        i('ChevronRight', 16),
      'booking' + sel(plan.booked),
    ) +
    (overnightHint(s) ? '<p class="fine red">' + overnightHint(s) + '</p>' : '') +
    (calc.warnings.length
      ? btn(
          'warnings',
          i('TriangleAlert', 18) +
            calc.warnings.length +
            ' 项时间冲突，查看并调整' +
            i('ChevronRight', 16),
          'warnings',
        )
      : '') +
    '<div class="trail">' +
    rows
      .map((r, n) => {
        const p = point(r.idx)
        return (
          '<div class="trip-stop">' +
          (n
            ? '<div class="leg">' +
              i('CarFront', 14) +
              (r.min ? '约 ' + duration(r.min) + ' · ' + r.km + ' km' : '同一地点') +
              '</div>'
            : '') +
          '<div class="stoprow"><time>' +
          clock(r.arrive) +
          '</time><span class="stopdot ' +
          p.kind +
          '">' +
          (r.idx > 1 ? n : i(icons[p.kind], 17)) +
          '</span>' +
          btn(
            'poi:' + r.idx,
            '<strong>' +
              esc(p.name) +
              (plan.locked.includes(r.idx) ? i('LockKeyhole', 13) : '') +
              '</strong><small>' +
              (r.coffee || r.packed ? i('Coffee', 14, 'cup') : '') +
              esc(r.note) +
              '</small>' +
              (r.warn ? '<small class="red">' + esc(r.warn) + '</small>' : ''),
            'stopname',
          ) +
          (r.idx > 1 && !plan.locked.includes(r.idx)
            ? ib('swap:' + r.idx, 'ArrowLeftRight', '换一站', 'change', 17)
            : ib('poi:' + r.idx, 'ChevronRight', '地点详情', 'change', 16)) +
          '</div></div>'
        )
      })
      .join('') +
    reminder +
    '</div>' +
    btn('add', i('Plus', 16) + '添加停留点', 'addstop') +
    (plan.version ? proposal : '') +
    '<p class="fine">按距离估算车程，未计渡轮、拥堵和道路限制。每次异地停车预留 5 分钟。营业、通行与余位请在出发前核对。' +
    '</p>'
  $('dock').innerHTML =
    '<div class="trip-actions">' +
    btn('time', i('Clock3', 15) + clock(day ? calc.days[1][0].arrive : plan.depart) + ' 出发', 'chip') +
    btn('extra:skill', i('BookOpen', 15) + '复制行程', 'chip') +
    btn('save', i('Check', 16) + '已保存', 'chip') +
    '</div>'
  pinPath(reset)
}
function showPlans() {
  $('tools').innerHTML =
    '<div class="listtitle"><h1>我的行程</h1>' +
    btn('explore', i('Plus', 18) + '新建行程', 'linkbtn') +
    '</div>'
  $('scroll').innerHTML = trips.length
    ? trips
        .map((p, n) => {
          const a = site(p.id),
            o = origins.find((q) => q.id === p.origin) || origins[0]
          return btn(
            'trip:' + n,
            pic(a) +
              '<span><small>' +
              (p.conflictCopy ? '同步副本 · ' : '') +
              new Date(p.date).getUTCFullYear() +
              ' · ' +
              showPair(p.date) +
              '</small><strong>' +
              esc(a.name) +
              '</strong><small>' +
              o.name +
              '出发 · ' +
              (a.demo ? '示例行程' : p.booked ? '已核对过夜安排' : '待核对过夜安排') +
              '</small></span>' +
              i('ChevronRight', 18),
            'saved',
          )
        })
        .join('')
    : '<div class="empty-pic">' +
      pic(all[0]) +
      '</div>' +
      empty(
        'Route',
        '从一个泊点开始',
        '选好住处后，泊野会把吃饭、泡汤和周边观光排在一起。',
        btn('explore', '去选车中泊地', 'primary'),
      )
  map.show({
    mode,
    home,
    localView: !trips.length,
    all: trips.length ? all.filter((a) => trips.some((p) => p.id === a.id)) : all,
    onPin: (id) => (trips.length ? openPlan(trips.find((p) => p.id === id)) : act('open:' + id)),
  })
}
function paint(reset = true) {
  const y = reset ? 0 : $('scroll').scrollTop
  $('dock').innerHTML = ''
  chrome()
  if (mode === 'detail') detail(reset)
  else if (mode === 'plan') itinerary(reset)
  else if (mode === 'trips') showPlans()
  else renderList(reset)
  $('scroll').scrollTop = y
  panel.refresh()
  if (deferred) queueMicrotask(flush)
}
function save() {
  if (plan.stops) plan.stops = s.spots
  trips = [plan, ...trips.filter((p) => p.key !== plan.key)]
  persist()
}
function update(msg, reset = false) {
  save()
  close()
  paint(reset)
  if (msg) toast(msg)
}
function openPlan(p) {
  plan = p
  s = site(p.id)
  s = syncStops(s, p.stops)
  mode = 'plan'
  day = 0
  showHome = false
  focus = -1
  home = origins.find((o) => o.id === p.origin) || origins[0]
  when = p.date
  mobileMap = false
  full = false
  paint()
}
function start(want) {
  let p = trips.find((t) => t.id === s.id && t.date === when && t.origin === home.id)
  if (!p) {
    const base = tripSite(s)
    p = { ...initial(base, home, when), origin: home.id, date: when, key: Date.now(), stops: base.spots }
  }
  let msg = ''
  if (want >= 2) {
    const result = addFromDetail(site(p.id), p, point(want))
    want = result.idx
    msg = result.added ? '已加到第二天' : '已在行程中'
  }
  plan = p
  s = syncStops(site(p.id), p.stops)
  save()
  close()
  openPlan(p)
  if (want >= 2) {
    day = plan.days.findIndex((d) => d.includes(want))
    paint()
    toast(msg)
  }
}
function filterDialog() {
  const byType =
    '<h3>泊点类型</h3><div class="pick">' +
    Object.entries(categories)
      .map(([k, v]) => btn('draft:category:' + k, v, 'chip' + sel(k === draft.category)))
      .join('') +
    '</div>'
  const choices = (which, set) =>
    '<div class="pick">' +
    set.map(([k, v]) => btn('draft:' + which + ':' + k, v, 'chip' + sel(draft[which] === k))).join('') +
    '</div>'
  dialog(
    '筛选车中泊地点',
    byType +
      '<h3>单程车程</h3>' +
      choices('time', [
        [0, '不限'],
        [60, '1 小时内'],
        [120, '2 小时内'],
        [180, '3 小时内'],
      ]) +
      '<h3>每晚起价</h3>' +
      choices('cost', [
        [0, '不限'],
        [3000, '¥3,000 以内'],
        [4000, '¥4,000 以内'],
      ]) +
      '<h3>景观和设施</h3><div class="pick">' +
      tags
        .map((t) => btn('draft:f:' + t, i(icons[t], 16) + t, 'chip' + sel(draft.features.includes(t))))
        .join('') +
      '</div><p class="fine">温泉含约 15 分钟内的洗浴设施，餐饮和补给含约 20 分钟内的餐厅、超市或商场。价格未知的地点不会出现在限价结果里。</p>',
    btn('draft:clear', '重置', 'subbtn') +
      btn('apply', '查看 ' + results(draft).length + ' 个地点', 'primary grow'),
  )
}
const options = (a, arr, selected) =>
  arr
    .map((label, x) =>
      btn(
        a + ':' + x,
        label + (x === selected ? i('Check', 17) : ''),
        'row between' + sel(x === selected),
      ),
    )
    .join('')
const timeField = (id, label, v) =>
  '<label class="field">' +
  label +
  '<input id="' +
  id +
  '" type="time" required value="' +
  clock(v) +
  '"></label>'
function replaceStop(old, n) {
  const list = plan.days[day]
  if (plan.locked.includes(old) || !list.includes(old) || list.includes(n)) return
  if (!day && plan.dinner === old) plan.dinner = n
  list[list.indexOf(old)] = n
  update('已更换，车程和时间已更新', true)
}
function swap(idx) {
  const row = calc.days[day].find((r) => r.idx === idx)
  const arr = s.spots
    .filter(
      (p) =>
        p.kind === point(idx).kind &&
        !plan.days[day].includes(p.idx) &&
        eligibleReplacement(p, row, plan, day),
    )
    .sort((a, b) => {
      const score = (p) =>
        Number(row.coffee && !p.coffee) * 2 +
        Number((p.end && clock(row.arrive) > p.end) || 0) -
        (row.meal === 'dinner' && onSite(s, p) ? 3 : 0)
      return score(a) - score(b)
    })
  dialog(
    '换掉「' + esc(point(idx).name) + '」',
    arr.length
      ? arr.map((p) => poiRow(p, 'swapTo:' + idx + ':' + p.idx)).join('')
      : '<p>这个地区暂时没有同类备选。可以移除这一站，再安排其他活动。</p>',
    btn('remove:' + idx, '移除这一站', 'subbtn red'),
  )
}
function act(action) {
  const [a, b, c] = action.split(':'),
    k = Number(b),
    n = Number(c)
  if (Object.hasOwn(library, a)) return library[a]()
  if (Object.hasOwn(panel.actions, a)) {
    panel.actions[a]()
    panel.refresh()
    return
  }
  switch (a) {
    case 'close':
      return close()
    case 'extra':
      return editStops(b, c)
    case 'cancelPick':
      return picking?.()
    case 'useCenter':
      return picking?.(map.position())
    case 'coffee':
      return previewRebuild(true)
    case 'rebuild':
      return previewRebuild()
    case 'acceptPlan':
      return swapVersion(proposed)
    case 'restore':
      return swapVersion(plan.previousVersion)
    case 'explore':
    case 'trips':
    case 'favs':
      close()
      return changeSection(a)
    case 'mobile':
      mobileMap = !mobileMap
      chrome()
      return
    case 'full':
      full = !full
      chrome()
      return
    case 'plus':
    case 'minus':
      map.zoom(a === 'plus' ? 1 : -1)
      return
    case 'national':
      map.national()
      return
    case 'cat':
      filters.category = b
      paint()
      return
    case 'groupOpen':
      close()
      return mode === 'trips' && trips.length
        ? openPlan(trips.find((t) => t.id === b))
        : act('open:' + b)
    case 'more':
      return more()
    case 'fit':
      map.fit()
      return
    case 'origin':
      return dialog(
        '从哪里出发',
        options(
          'from',
          origins.map((o) => o.name + ' · ' + o.jp),
          origins.indexOf(home),
        ) + '<p class="fine">以所选车站为起点，按距离估算车程。跨海与山路需另行核实。</p>',
      )
    case 'from':
      home = origins[k]
      store('origin', home.id)
      close()
      if (mode === 'plan') {
        plan.origin = home.id
        save()
      }
      paint()
      return
    case 'date':
      return dialog(
        '选择出发日期',
        '<p>两天一夜，按日本当地时间安排行程。</p>' +
          [0, 7, 14]
            .map((offset, j) => {
              const date = dateStr(dayAfter(weekend(), offset))
              return btn(
                'onDate:' + date,
                (j === 0 ? '最近的周末' : j === 1 ? '下个周末' : '两周后') +
                  '<span>' +
                  showPair(date) +
                  '</span>',
                'row between' + sel(when === date),
              )
            })
            .join('') +
          '<label class="field">其他日期<input type="date" required id="departDate" min="' +
          today() +
          '" value="' +
          when +
          '"></label>' +
          (mode === 'plan' ? '<p class="fine">改期后需要重新确认预约与营业时间。</p>' : ''),
        btn('onDate', '应用日期', 'primary wide'),
      )
    case 'onDate': {
      const value = b || $('departDate').value
      if (!value || value < today()) {
        $('departDate')?.reportValidity()
        return
      }
      close()
      if (when === value) return
      when = value
      store('date', when)
      if (mode === 'plan') {
        plan.date = when
        plan.booked = false
        update('行程已改期，请重新确认预约')
      } else {
        if (mode === 'detail') paint(false)
        else header()
        toast('已选 ' + showPair(when))
      }
      return
    }
    case 'profile':
      dialog(
        '旅行偏好',
        btn(
          'origin',
          '常用出发地<span>' + home.name + ' ' + i('ChevronRight', 16) + '</span>',
          'row between',
        ) +
          btn(
            'date',
            '出发日期<span>' + showPair(when) + ' ' + i('ChevronRight', 16) + '</span>',
            'row between',
          ) +
          btn(
            'library',
            '地点库<span>' + fmt(all.length) + ' 个泊点 ' + i('ChevronRight', 16) + '</span>',
            'row between',
          ) +
          panel.profile() +
          '<h3>泊野 TabiVan · 开源版</h3><p>从一个过夜地点出发，安排两天的观光、餐饮、咖啡与洗浴。示例地点均为虚构，真实出行请导入自己的资料。</p>' +
          btn('credits', '地图与开源许可' + i('ChevronRight', 17), 'row between'),
      )
      panel.refresh()
      return
    case 'credits':
      return dialog(
        '地图与开源许可',
        '<p>离线概览采用 ' +
          link('https://www.naturalearthdata.com/', 'Natural Earth') +
          ' 的日本轮廓。在线底图由 ' +
          link('https://openfreemap.org/', 'OpenFreeMap') +
          ' 和 OpenMapTiles 提供，数据来自 ' +
          link('https://www.openstreetmap.org/copyright', 'OpenStreetMap 贡献者') +
          '（ODbL）。加载在线地图时，地图服务会收到所在区域的图块请求。</p><p>路线仅为示意，不能用作导航。</p><a href="LICENSE.txt" target="_blank" rel="noopener">MIT 许可</a> · <a href="NOTICE.txt" target="_blank" rel="noopener">第三方声明</a>',
      )
    case 'filters':
      draft = copy(filters)
      return filterDialog()
    case 'draft':
      if (b === 'clear') draft = blank()
      else if (b === 'category') draft.category = c
      else if (b === 'f') draft.features = toggle(draft.features, c)
      else draft[b] = n
      return filterDialog()
    case 'apply':
      filters = draft
      close()
      paint()
      return
    case 'tag':
      filters.features = toggle(filters.features, b)
      paint()
      return
    case 'reset':
      changeSection(mode)
      return
    case 'sort':
      return dialog('排序方式', options('setSort', sortNames, sort))
    case 'setSort':
      sort = k
      close()
      paint()
      return
    case 'fav': {
      fav = toggle(fav, b)
      if (persist()) toast(fav.includes(b) ? '已加入收藏夹' : '已取消收藏')
      if (mode === 'detail') {
        const control = $('tools').querySelector('.flat-heart')
        control.classList.toggle('selected', fav.includes(b))
        control.title = fav.includes(b) ? '取消收藏泊点' : '收藏泊点'
        control.setAttribute('aria-label', control.title)
      } else if (mode === 'favs') paint(false)
      else document.querySelector('[data-card="' + b + '"] .heart').outerHTML = heart(site(b))
      return
    }
    case 'open':
      previous = mode === 'favs' ? 'favs' : 'explore'
      savedScroll = $('scroll').scrollTop
      s = site(b)
      mode = 'detail'
      full = mobileMap = false
      kind = ''
      focus = -1
      paint()
      return
    case 'back':
      mode = previous
      returning = true
      paint()
      returning = false
      $('scroll').scrollTop = savedScroll
      return
    case 'note':
      return dialog(
        '私人笔记',
        '<label class="field">记下「' +
          esc(s.name) +
          '」的泊车体验<textarea maxlength="800" id="memo" placeholder="夜间噪音、洗浴、下次想去的店…">' +
          esc(notes[s.id]) +
          '</textarea></label>',
        btn('saveNote', '保存笔记', 'primary wide'),
      )
    case 'saveNote':
      notes[s.id] = $('memo').value.trim()
      store('notes', notes)
      close()
      paint(false)
      return
    case 'ptype':
      kind = b
      close()
      paint(false)
      map.fit()
      return
    case 'near':
    case 'layers': {
      const st = mode === 'detail' ? '周边图层' : '地图图层'
      let html =
        btn(
          'terrain',
          '<span>' +
            i('Trees', 19) +
            ' 自然底图</span>' +
            (document.body.dataset.style !== 'light' ? i('Check', 18) : ''),
          'row between',
        ) +
        btn(
          'light',
          '<span>' +
            i('Map', 19) +
            ' 浅色底图</span>' +
            (document.body.dataset.style === 'light' ? i('Check', 18) : ''),
          'row between',
        )
      if (mode === 'detail')
        html +=
          '<h3>周边地点</h3>' +
          ['', 'bath', 'shop', 'food', 'view']
            .map((v) =>
              btn(
                'ptype:' + v,
                (labels[v] || '全部') + (kind === v ? i('Check', 16) : ''),
                'row between',
              ),
            )
            .join('')
      if (mode === 'explore' || mode === 'favs')
        html += btn('filters', '筛选车中泊地点' + i('SlidersHorizontal', 19), 'row between')
      return dialog(st, html)
    }
    case 'light':
    case 'terrain':
      document.body.dataset.style = a
      store('style', a)
      close()
      return
    case 'poi':
      return poi(k)
    case 'show':
      close()
      mobileMap = window.innerWidth <= 720
      chrome()
      requestAnimationFrame(() => requestAnimationFrame(() => map.center(point(k), 12.5)))
      return
    case 'make':
      return start()
    case 'with':
      return start(k)
    case 'trip':
      return openPlan(trips[k])
    case 'focusMap':
      showHome = !showHome
      mapButtons()
      pinPath(true)
      return
    case 'day':
      day = k
      focus = -1
      paint()
      return
    case 'planmenu':
      return dialog(
        '管理行程',
        btn('rebuild', '重新规划预览' + i('RefreshCw', 17), 'row between') +
          (plan.previousVersion
            ? btn('restore', '恢复上一版行程' + i('RotateCcw', 17), 'row between')
            : '') +
          btn('extra:skill', '复制行程' + i('BookOpen', 17), 'row between') +
          btn('lodging', '查看住宿详情' + i('ChevronRight', 17), 'row between') +
          btn('date', '更改日期' + i('CalendarDays', 17), 'row between') +
          btn(
            'booking',
            (s.imported ? '核对过夜安排' : '登记预约状态') + i('CalendarClock', 17),
            'row between',
          ) +
          btn('discard', '删除本次行程' + i('Trash2', 17), 'row between red'),
      )
    case 'lodging':
      close()
      previous = 'trips'
      mode = 'detail'
      kind = ''
      paint()
      return
    case 'discard':
      return dialog(
        '删除本次行程？',
        '<p>' +
          (hosted ? '联网后，其他设备上的这条行程也会删除。' : '会移除本机的这条行程。') +
          '不影响收藏、笔记或实际预订。</p>',
        btn('close', '取消', 'subbtn') + btn('discardYes', '删除', 'primary'),
      )
    case 'discardYes':
      trips = trips.filter((t) => t.key !== plan.key)
      persist()
      close()
      changeSection('trips')
      return
    case 'booking':
      return dialog(
        '过夜安排',
        '<h3>' +
          esc(s.name) +
          '</h3>' +
          rule(s) +
          tonight() +
          '<p class="fine">只记录核对进度，不会向场地发送预订。</p>',
        btn('toggleBooking', plan.booked ? '改为未核对' : '标记为已核对', 'primary wide'),
      )
    case 'toggleBooking':
      plan.booked = !plan.booked
      update('已更新过夜记录')
      return
    case 'warnings':
      return dialog(
        '行程提醒',
        calc.warnings.map((v) => '<p>' + esc(v) + '</p>').join(''),
        btn('time', '调整时间', 'primary wide'),
      )
    case 'time':
      return dialog(
        '调整行程时间',
        timeField('starttime', '第一天出发', plan.depart) +
          timeField('secondtime', '第二天出发', calc.days[1][0].arrive) +
          timeField('endtime', '次日期望最晚到家', plan.returnBy) +
          '<p class="fine">保留所选地点与顺序，重算到达时间并标出可能赶不上的安排。</p>',
        btn('timeSet', '更新行程', 'primary wide'),
      )
    case 'timeSet': {
      if (
        !$('starttime').reportValidity() ||
        !$('secondtime').reportValidity() ||
        !$('endtime').reportValidity()
      )
        return
      plan.manualDeparture = true
      plan.manualSecond = true
      plan.depart2 = $('secondtime').valueAsNumber / 60000
      plan.depart = $('starttime').valueAsNumber / 60000
      plan.returnBy = $('endtime').valueAsNumber / 60000
      update('到达时间已更新')
      return
    }
    case 'lock':
      plan.locked = toggle(plan.locked, k)
      update(plan.locked.includes(k) ? '已锁定地点' : '已解锁')
      return
    case 'swap':
      return swap(k)
    case 'swapTo':
      return replaceStop(k, n)
    case 'remove':
      if (!day && plan.dinner === k) plan.dinner = null
      if (!plan.locked.includes(k)) plan.days[day] = plan.days[day].filter((k2) => k2 !== k)
      return update('已移除，行程已更新', true)
    case 'moves':
      return dialog(
        '移到哪一站之前？',
        plan.days[day]
          .filter((v) => v !== k)
          .map((v) => btn('moveTo:' + k + ':' + v, esc(point(v).name), 'row'))
          .join('') + btn('moveTo:' + k + ':0', '移至当天最后', 'row'),
      )
    case 'moveTo': {
      if (plan.locked.includes(k)) return
      let arr = plan.days[day].filter((q) => q !== k)
      arr.splice(n === 0 ? arr.length : arr.indexOf(n), 0, k)
      plan.days[day] = arr
      return update('行程顺序已调整', true)
    }
    case 'add':
      return editStops('open')
  }
}
document.body.addEventListener('click', (e) => {
  const button = e.target.closest('[data-act]')
  if (button) {
    act(button.dataset.act)
    return
  }
  if (e.target === $('dialog')) {
    const r = e.target.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
  }
})
$('scroll').addEventListener('pointerover', (e) => {
  const card = e.target.closest('[data-card]')
  if (card) map.highlight(card.dataset.card)
})
$('scroll').addEventListener('pointerout', (e) => {
  if (e.target.closest('[data-card]') && !e.relatedTarget?.closest?.('[data-card]')) map.highlight(null)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('dialog').open) {
    if (picking) return picking()
    if (mobileMap || full) {
      mobileMap = false
      full = false
      chrome()
    } else if (mode === 'detail') act('back')
  }
})
document.body.dataset.style = load('style', 'terrain')
const requested = new URLSearchParams(location.search)
if (Object.hasOwn(categories, requested.get('type'))) filters.category = requested.get('type')
filters.pref =
  prefectures.find((p) => p === requested.get('pref') || cn(p) === requested.get('pref')) || ''
const entry = site(requested.get('site'))
if (entry) act('open:' + entry.id)
else paint()

if (__TABIVAN_SYNC__ && vault)
  watch = watchVault(
    vault,
    (value, check) => panel.status(saveFailed ? 'storage' : value, check),
    onSync,
  )
installOffline()
