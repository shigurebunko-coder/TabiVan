import outlines from '../data/japan.json'
import L from 'leaflet'
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import { icon } from './icons'
import { escape as esc } from './util'
import { bindZoom, clampZoom, minZoom, maxZoom, zoomStep } from './zoom.js'
const lockedTiles = new Map(),
  requests = new Map()
let currentSource

// Natural Earth rings, preprojected into the unit Web Mercator square.
// Draw before the network request so an offline map never waits on a timeout.
const coast = outlines.map((ring) => {
  const points = ring.map(([lon, lat]) => [
    (lon + 180) / 360,
    (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
  ])
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  return {
    points,
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  }
})
function overview(el, z, x, y) {
  const c = el.getContext('2d'),
    n = 2 ** z
  c.setTransform(2, 0, 0, 2, 0, 0)
  c.fillStyle = '#b9dbe1'
  c.fillRect(0, 0, 512, 512)
  c.fillStyle = '#eef1df'
  c.strokeStyle = '#a5c6bd'
  for (const ring of coast) {
    if (ring.right * n < x || ring.left * n > x + 1 || ring.bottom * n < y || ring.top * n > y + 1)
      continue
    c.beginPath()
    for (const [u, v] of ring.points) c.lineTo((u * n - x) * 512, (v * n - y) * 512)
    c.closePath()
    c.fill()
    c.stroke()
  }
  c.strokeStyle = 'rgba(47,97,77,0.06)'
  for (let k = 0; k < 512; k += 128) {
    c.beginPath()
    c.moveTo(k + 0.5, 0)
    c.lineTo(k + 0.5, 512)
    c.moveTo(0, k + 0.5)
    c.lineTo(512, k + 0.5)
    c.stroke()
  }
}
async function getTile(z, x, y) {
  const id = [z, x, y].join('-')
  if (lockedTiles.has(id)) return lockedTiles.get(id)
  if (requests.has(id)) return requests.get(id)
  const task = (async () => {
    try {
      if (!navigator.onLine) return
      if (!currentSource)
        currentSource = fetch('https://tiles.openfreemap.org/planet', {
          signal: AbortSignal.timeout(5500),
          credentials: 'omit',
        })
          .then((r) => r.json())
          .then((data) => data.tiles[0])
          .catch(() => {
            currentSource = null
          })
      const template = await currentSource
      if (!template || new URL(template).origin !== 'https://tiles.openfreemap.org') return
      const r = await fetch(template.replace('{z}', z).replace('{x}', x).replace('{y}', y), {
        signal: AbortSignal.timeout(6000),
        credentials: 'omit',
      })
      if (!r.ok) return
      const bytes = new Uint8Array(await r.arrayBuffer())
      const t = new VectorTile(new Pbf(bytes))
      if (lockedTiles.size > 60) lockedTiles.delete(lockedTiles.keys().next().value)
      lockedTiles.set(id, t)
      return t
    } catch {
    } finally {
      queueMicrotask(() => requests.delete(id))
    }
  })()
  requests.set(id, task)
  return task
}
function paint(canvas, data, z, mult = 1, dx = 0, dy = 0) {
  const c = canvas.getContext('2d'),
    r = canvas.width / 512
  c.setTransform(r, 0, 0, r, 0, 0)
  c.fillStyle = '#f6f5ed'
  c.fillRect(0, 0, 512, 512)
  if (!data) return
  const land = {}
  function paths(name, choose) {
    const layer = data.layers[name]
    if (!layer) return {}
    let out = {}
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i),
        s = (512 * mult) / f.extent,
        key = choose(f.properties)
      if (!key) continue
      const p = (out[key] ||= new Path2D())
      for (const ring of f.loadGeometry()) {
        if (!ring.length) continue
        p.moveTo(ring[0].x * s - 512 * dx, ring[0].y * s - 512 * dy)
        for (let j = 1; j < ring.length; j++)
          p.lineTo(ring[j].x * s - 512 * dx, ring[j].y * s - 512 * dy)
        if (f.type === 3) p.closePath()
      }
    }
    return out
  }
  function fill(by, color) {
    if (by) {
      c.fillStyle = color
      c.fill(by)
    }
  }
  function stroke(p, color, w) {
    if (p) {
      c.strokeStyle = color
      c.lineWidth = w
      c.stroke(p)
    }
  }
  const area = paths('landuse', (a) => a.class)
  for (const k of ['neighbourhood', 'residential', 'suburb']) fill(area[k], '#efeee7')
  for (const k of ['grass', 'forest', 'park', 'cemetery', 'recreation_ground']) fill(area[k], '#cde7c2')
  const parks = paths('park', (a) => a.class === 'national_park' && 'p')
  fill(parks.p, '#e3efda')
  const greenery = paths('landcover', (a) => a.class)
  fill(greenery.farmland, '#f0f2e5')
  fill(greenery.grass, '#deedcf')
  fill(greenery.wood, '#c6e5bd')
  fill(greenery.wetland, '#c9e4d2')
  const water = paths('water', (a) => 'w')
  fill(water.w, '#abd9ea')
  stroke(paths('waterway', (a) => (a.class === 'river' ? 'r' : 's')).r, '#a5d5e8', z > 9 ? 2 : 1)
  if (z >= 13) fill(paths('building', (a) => 'b').b, '#e6e2da')
  const roads = paths('transportation', (a) => a.class)
  c.lineJoin = c.lineCap = 'round'
  c.setLineDash([6, 4])
  stroke(roads.ferry, '#8abbcd', 1)
  c.setLineDash([])
  const widths = { minor: 1.3, tertiary: 1.65, secondary: 1.45, primary: 1.9, trunk: 2.6, motorway: 3.8 }
  const sc = (z <= 7 ? 0.77 : z <= 9 ? 0.92 : z <= 11 ? 1.12 : 1.5) * Math.min(1.55, Math.sqrt(mult))
  for (const [k, w] of Object.entries(widths))
    stroke(
      roads[k],
      k === 'motorway' ? '#e0c88a' : k === 'trunk' ? '#e6d7b1' : '#dadbd3',
      (w + 1.1) * sc,
    )
  for (const [k, w] of Object.entries(widths))
    stroke(roads[k], k === 'motorway' ? '#ffe3a4' : k === 'trunk' ? '#fff4d4' : '#ffffff', w * sc)
  stroke(roads.rail, '#99a6a359', 0.8 * sc)
  c.setLineDash([5, 4])
  stroke(paths('boundary', (a) => a.admin_level <= 4 && !a.maritime && 'a').a, '#91a793', 1.1)
  c.setLineDash([])
  if (z >= 8 && mult === 1) {
    const pl = data.layers.place,
      points = []
    if (pl)
      for (let n = 0; n < pl.length; n++) {
        const f = pl.feature(n),
          p = f.properties
        if (!['town', 'village', 'city', 'suburb', 'neighbourhood'].includes(p.class)) continue
        if (z < 10 && !['town', 'village'].includes(p.class)) continue
        const name = p['name:ja'] || p.name
        if (!name || name.length > 12) continue
        const first = f.loadGeometry()[0]?.[0]
        if (!first) continue
        const x = (first.x * 512) / f.extent,
          y = (first.y * 512) / f.extent
        if (
          x < 31 ||
          x > 481 ||
          y < 14 ||
          y > 498 ||
          points.some(
            (t) => Math.abs(t.x - x) < (z < 10 ? 145 : 83) && Math.abs(t.y - y) < (z < 10 ? 88 : 41),
          )
        )
          continue
        c.textAlign = 'center'
        c.font = (p.class === 'city' ? 'bold 14px' : '12px') + ' system-ui'
        c.lineWidth = 3
        c.strokeStyle = '#fffffaf2'
        c.strokeText(name, x, y)
        c.fillStyle = '#637269'
        c.fillText(name, x, y)
        points.push({ x, y })
      }
  }
}
const Land = L.GridLayer.extend({
  getEvents() {
    // These canvas tiles have fixed geographic coordinates. Let GridLayer
    // reposition and prune them instead of repainting every fractional step.
    const events = L.GridLayer.prototype.getEvents.call(this)
    delete events.viewprereset
    return events
  },
  createTile(pos, done) {
    const z = pos.z - 1,
      el = document.createElement('canvas')
    el.height = el.width = 1024
    const { x, y } = pos
    // Beyond the last source level, draw the appropriate subregion of the
    // vector data at canvas resolution instead of stretching a bitmap.
    const sourceZ = Math.min(z, 14),
      scale = 2 ** (z - sourceZ)
    const sourceX = Math.floor(x / scale),
      sourceY = Math.floor(y / scale)
    const cached = (z, x, y) => {
      const id = [z, x, y].join('-')
      return lockedTiles.has(id)
    }
    let ready = false
    const show = () => {
      if (!ready) {
        ready = true
        done(null, el)
      }
    }
    overview(el, z, x, y)
    queueMicrotask(show)
    // Prefer a previously viewed tile when zooming.
    // A detailed online tile, if available, replaces this stand-in.
    if (!cached(sourceZ, sourceX, sourceY))
      for (let prev = sourceZ - 1; prev >= 3; prev--) {
        const mult = 2 ** (z - prev),
          px = Math.floor(x / mult),
          py = Math.floor(y / mult)
        if (!cached(prev, px, py)) continue
        getTile(prev, px, py).then((parent) => {
          if (parent && !el.populated && !el.discarded) {
            paint(el, parent, prev, mult, x % mult, y % mult)
            show()
          }
        })
        break
      }
    getTile(sourceZ, sourceX, sourceY).then((tile) => {
      if (el.discarded) return
      if (tile) {
        el.populated = true
        paint(el, tile, sourceZ, scale, x % scale, y % scale)
      }
      show()
    })
    return el
  },
})
const cities = [
  [43.06, 141.35, '札幌', 1],
  [34.69, 135.5, '大阪', 1],
  [33.59, 130.4, '福冈', 1],
  [38.27, 140.87, '仙台', 1],
  [35.18, 136.91, '名古屋', 1],
  [34.39, 132.46, '广岛', 1],
  [26.21, 127.68, '那霸', 1],
  [43.77, 142.36, '旭川', 2],
  [42.98, 144.38, '钏路', 2],
  [41.77, 140.73, '函馆', 2],
  [40.82, 140.74, '青森', 2],
  [39.7, 141.15, '盛冈', 2],
  [39.72, 140.1, '秋田', 2],
  [38.26, 140.34, '山形', 2],
  [37.76, 140.47, '福岛', 2],
  [37.92, 139.04, '新潟', 2],
  [36.7, 137.21, '富山', 2],
  [36.56, 136.66, '金泽', 2],
  [36.06, 136.22, '福井', 2],
  [35.42, 136.76, '岐阜', 2],
  [34.73, 136.51, '津', 2],
  [35.01, 135.86, '大津', 2],
  [35.01, 135.77, '京都', 2],
  [34.69, 135.19, '神户', 2],
  [34.68, 135.81, '奈良', 2],
  [34.23, 135.17, '和歌山', 2],
  [34.66, 133.93, '冈山', 2],
  [35.5, 134.24, '鸟取', 2],
  [35.47, 133.05, '松江', 2],
  [34.18, 131.47, '山口', 2],
  [34.07, 134.55, '德岛', 2],
  [34.34, 134.04, '高松', 2],
  [33.84, 132.77, '松山', 2],
  [33.56, 133.53, '高知', 2],
  [33.25, 130.3, '佐贺', 2],
  [32.75, 129.88, '长崎', 2],
  [32.8, 130.71, '熊本', 2],
  [33.24, 131.61, '大分', 2],
  [31.91, 131.42, '宫崎', 2],
  [31.6, 130.56, '鹿儿岛', 2],
  [24.34, 124.16, '石垣', 2],
  [24.81, 125.28, '宫古岛', 2],
  [28.38, 129.49, '奄美', 2],
  [35.681, 139.76, '东京', 1],
  [35.45, 139.63, '横滨', 1],
  [35.86, 139.64, '埼玉', 2],
  [35.61, 140.115, '千叶', 2],
  [36.555, 139.882, '宇都宫', 2],
  [36.369, 140.46, '水户', 2],
  [36.39, 139.06, '前桥', 2],
  [35.662, 138.57, '甲府', 2],
  [35.7, 139.412, '立川'],
  [35.327, 139.55, '镰仓'],
  [35.232, 139.106, '小田原'],
  [35.156, 138.676, '富士'],
  [36.327, 139.004, '高崎'],
  [36.15, 139.389, '熊谷'],
  [36.085, 140.12, '筑波'],
  [35.987, 139.079, '秩父'],
  [35.81, 140.31, '成田'],
  [35.727, 140.826, '铫子'],
  [35.374, 139.918, '木更津'],
  [36.034, 140.605, '鹿岛'],
  [36.59, 140.65, '日立'],
  [36.75, 139.6, '日光'],
  [36.31, 139.806, '小山'],
  [36.93, 138.95, '水上'],
  [36.34, 138.59, '轻井泽'],
  [36.04, 138.11, '诹访'],
  [35.237, 140.359, '胜浦'],
  [35.111, 140.102, '鸭川'],
  [35.55, 139.342, '相模原'],
  [35.477, 138.78, '河口湖'],
  [35.94, 139.485, '川越'],
  [36.285, 139.38, '太田'],
  [35.79, 139.9, '松户'],
  [35.408, 140.319, '茂原'],
  [35.089, 139.073, '热海'],
  [34.974, 138.388, '静冈'],
  [36.89, 140.023, '那须盐原'],
  [37.05, 140.882, '磐城'],
  [36.58, 138.17, '长野'],
  [36.235, 137.971, '松本'],
  [36.19, 140.276, '石冈'],
  [36.58, 139.04, '涩川'],
  [36.577, 140.17, '茂木'],
  [35.831, 138.94, '奥多摩'],
  [35.237, 139.69, '横须贺'],
  [36.448, 138.848, '榛名山'],
  [35.901, 140.49, '香取'],
  [34.811, 139.02, '下田'],
  [36.17, 139.715, '古河'],
  [35.509, 140.011, '市原'],
  [35.698, 138.939, '大月'],
  [35.477, 139.158, '秦野'],
  [35.21, 141.019, '太 平 洋', 4],
  [35.23, 139.794, '东京湾', 5],
  [36.04, 140.402, '霞浦', 5],
  [34.981, 139.418, '相模湾', 5],
]
function boundsOf(el, margin = 0) {
  let b = el.getBoundingClientRect()
  return [b.left - margin, b.top - margin, b.right + margin, b.bottom + margin]
}
function hits(a, b) {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
}
const categories = { michi: '道之驿', rv: 'RV', camp: '营地', sa: 'SA/PA', other: '车泊' }
const japan = L.latLngBounds([24.0, 122.75], [45.65, 146.25])
const valid = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng)
// Greedy screen-space grouping. A point only has to check anchors in its
// own cell and the eight adjacent cells, independent of the national total.
function groupsFor(map, sites) {
  const size = map.getSize(),
    zoom = map.getZoom()
  const radius =
    sites.length < 12
      ? 40
      : zoom < 6
        ? 70
        : zoom < 10
          ? Math.max(80, Math.min(112, Math.sqrt((size.x * size.y) / 56)))
          : zoom < 12
            ? 78
            : 60
  const groups = [],
    cells = new Map()
  const visible = map.getBounds()
  for (const s of sites) {
    if (!visible.contains(s)) continue
    const { x, y } = map.latLngToContainerPoint(s)
    const c = Math.floor(x / radius),
      r = Math.floor(y / radius)
    let best,
      limit = radius * radius
    for (let i = c - 1; i <= c + 1; i++)
      for (let j = r - 1; j <= r + 1; j++) {
        const bucket = cells.get(i * 65536 + j)
        if (!bucket) continue
        for (const g of bucket) {
          const delta = (g.x - x) ** 2 + (g.y - y) ** 2
          if (delta < limit) {
            best = g
            limit = delta
          }
        }
      }
    if (!best) {
      best = { x, y, totalX: 0, totalY: 0, sites: [] }
      groups.push(best)
      const key = c * 65536 + r
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key).push(best)
    }
    best.totalX += x
    best.totalY += y
    best.sites.push(s)
  }
  return groups
}
const offsets = [[0, 0]]
for (let radius = 10; radius <= 132; radius += 10) {
  for (let t = 0; t < 16; t++) {
    const angle = (t * Math.PI) / 8 - Math.PI / 2
    offsets.push([Math.round(Math.cos(angle) * radius), Math.round(Math.sin(angle) * radius)])
  }
}
export function createMap(cb) {
  // Leaflet discards zoom requests during an animated zoom.
  const map = L.map('map', {
    attributionControl: false,
    zoomControl: false,
    minZoom,
    maxZoom,
    zoomSnap: zoomStep,
    zoomDelta: 1,
    zoomAnimation: false,
    fadeAnimation: false,
    scrollWheelZoom: false,
    touchZoom: true,
    bounceAtZoomLimits: false,
    trackResize: false,
    maxBounds: [
      [16, 111],
      [51, 162],
    ],
    maxBoundsViscosity: 1,
  }).setView([35.6812, 139.7671], 8.5)
  const resetWheel = bindZoom(map)
  new Land({ tileSize: 512, keepBuffer: 1, updateWhenIdle: true })
    .on('tileunload', (e) => {
      e.tile.discarded = true
    })
    .addTo(map)
  const pins = L.layerGroup().addTo(map),
    labels = L.layerGroup().addTo(map),
    lines = L.layerGroup().addTo(map)
  const pane = map.createPane('citylabels')
  pane.style.zIndex = 355
  pane.style.pointerEvents = 'none'
  let cfg,
    focused,
    mode,
    home,
    sites = [],
    framing = 'fit',
    picker,
    drawnRoute
  map.on('click', (e) => {
    if (picker) picker(e.latlng)
  })
  const which = new Map(),
    pointButtons = new Map()
  // Updating selection must not remove the button that opened the modal.
  function selectPoint(idx) {
    for (const p of cfg?.points || []) {
      if (p.boundsOnly) continue
      p.active = p.idx === idx
      pointButtons.get(p.idx)?.classList.toggle('active', p.active)
    }
  }
  let highlighted
  function marker(pos, html, klass, act, title = '', z = 0) {
    const m = L.marker(pos, {
      icon: L.divIcon({ className: klass, html, iconSize: [0, 0] }),
      keyboard: false,
      interactive: false,
      zIndexOffset: z,
    }).addTo(pins)
    const button = m.getElement().firstElementChild
    if (act) {
      L.DomEvent.disableClickPropagation(button)
      button.title = title
      button.setAttribute('aria-label', title)
      button.onclick = (e) => {
        e.stopPropagation()
        act()
      }
    }
    return m
  }
  function placeLabels() {
    labels.clearLayers()
    if (map.getZoom() >= 10.55) return
    const exclude = [
      ...document.querySelectorAll('.map-tag,.map-group,.spoint,.origin,.map-btn,.map-floating'),
    ].map((el) => boundsOf(el, 5))
    const frame = boundsOf(map.getContainer(), 3)
    for (const [lat, lng, title, k = 3] of cities) {
      const p = map.latLngToContainerPoint([lat, lng])
      if ((k === 2 && map.getZoom() < 5.7) || (k > 2 && map.getZoom() < 8.1)) continue
      const w = (title.length * (k === 1 ? 21 : k === 4 ? 25 : 15)) / 2
      const x = p.x + frame[0],
        y = p.y + frame[1]
      const rect = [x - w, y - 10, x + w, y + 10]
      if (
        x < frame[0] ||
        x > frame[2] ||
        y < frame[1] ||
        y > frame[3] ||
        exclude.some((b) => hits(b, rect))
      )
        continue
      L.marker([lat, lng], {
        icon: L.divIcon({
          html: '<div class="city c' + k + '">' + title + '</div>',
          className: 'cityholder',
          iconSize: [0, 0],
        }),
        pane: 'citylabels',
        interactive: false,
        keyboard: false,
      }).addTo(labels)
      exclude.push([x - w - 16, y - 16, x + w + 16, y + 16])
    }
  }
  function zoomGroup(items) {
    const bounds = L.latLngBounds(items)
    const group = cfg.onGroup || cb.onGroup
    const sameLocation = bounds.getNorthEast().equals(bounds.getSouthWest(), 1e-5)
    if (sameLocation || map.getZoom() >= 13.5) {
      if (group) group(items.map((s) => s.id))
      else cfg.onPin(items[0].id)
      return
    }
    const zoom = map.getBoundsZoom(bounds, false, L.point(120, 140))
    const next = Math.min(15, Math.max(map.getZoom() + 1.5, zoom))
    map.setView(bounds.getCenter(), next, { animate: false })
  }
  function highlight(id) {
    focused = id
    const el = which.get(id ?? cfg?.selected ?? sites[0]?.id)
    if (el === highlighted) return
    highlighted?.classList.remove('lit')
    highlighted = el
    highlighted?.classList.add('lit')
  }
  function redraw() {
    if (!cfg) return
    pins.clearLayers()
    which.clear()
    pointButtons.clear()
    highlighted = null
    const { route, points, selected, onPin } = cfg
    const bounds = map.getBounds().pad(0.4)
    const frame = map.getSize()
    if (!frame.x || !frame.y) return
    const container = boundsOf(map.getContainer())
    const used = [
      ...document.querySelectorAll(
        '#maptools .map-btn,#maptools .paired,#maptools .map-floating,#maptools .route-key',
      ),
    ]
      .filter((el) => el.offsetWidth)
      .map((el) => boundsOf(el, 5).map((v, k) => v - container[k % 2]))
    function shiftMarker(m, type = 'base') {
      const el = m.getElement().firstElementChild
      const isPin = type === 'base'
      const { x: cx, y: cy } = map.latLngToContainerPoint(m.getLatLng())
      const w = Math.max(44, el.offsetWidth + 10),
        h = Math.max(44, el.offsetHeight + 10)
      const centerY = isPin ? cy - el.offsetHeight / 2 - 6 : cy
      const box = [cx - w / 2, centerY - h / 2, cx + w / 2, centerY + h / 2]
      for (const [x, y] of offsets) {
        const r = box.map((v, i) => v + (i % 2 ? y : x))
        if (r[0] < 2 || r[2] > frame.x - 2 || r[1] < 2 || r[3] > frame.y - 6) continue
        if (used.some((b) => hits(b, r))) continue
        el.style.marginLeft = x + 'px'
        el.style.marginTop = y + 'px'
        used.push(r)
        if ((x || y) && type !== 'group') {
          const ty = y - (isPin ? el.offsetHeight / 2 + 5 : 0)
          // A shared car park can have two stops. Keep the leader line under
          // every marker so its anchor never paints over another stop's number.
          const html =
            '<span class="stem" style="width:' +
            Math.hypot(x, ty) +
            'px;transform:rotate(' +
            Math.atan2(ty, x) +
            'rad)"></span>'
          L.marker(m.getLatLng(), {
            pane: 'overlayPane',
            icon: L.divIcon({ className: 'guide', html, iconSize: [0, 0] }),
            keyboard: false,
            interactive: false,
          }).addTo(pins)
          el.classList.toggle('offset', !!(x || y))
        }
        break
      }
    }
    // Leaflet already reprojects the route when the viewport changes.
    if (route !== drawnRoute) {
      lines.clearLayers()
      drawnRoute = route
      for (const line of route || []) {
        const coords = line.path
        if (coords.length < 2) continue
        L.polyline(coords, { color: 'white', opacity: 0.94, weight: 7, interactive: false }).addTo(lines)
        L.polyline(coords, {
          color: line.day ? '#d27b3d' : '#107359',
          opacity: 0.95,
          weight: 4,
          dashArray: line.estimate ? '7 7' : null,
          interactive: false,
        }).addTo(lines)
      }
    }
    if (bounds.contains(home) && (!selected || mode === 'plan' || !points?.length)) {
      marker(
        home,
        '<button class="origin"><i></i><span>' + esc(home.name) + '</span></button>',
        'homeholder',
        cb.origin,
        '设置出发地',
        10,
      )
      const q = map.latLngToContainerPoint(home)
      used.push([q.x - 23, q.y - 22, q.x + 23, q.y + 42])
    }
    const addCamp = (s) => {
      if (!bounds.contains(s)) return
      const current =
        selected === s.id || focused === s.id || (!selected && !focused && s.id === sites[0]?.id)
      const hasPrice = Number.isFinite(s.price)
      let label = hasPrice
        ? '¥' + s.price.toLocaleString('en-US')
        : categories[s.category] || categories.other
      if (s.category === 'michi') {
        const station = s.name.replace(/^道の駅\s*/, '')
        label = Array.from(station).slice(0, 7).join('') + (Array.from(station).length > 7 ? '…' : '')
      } else if (s.category === 'sa')
        label = s.name.replace(/\s+/g, '').replace(/[（(]([^）)]+)[)）]/, ' $1')
      const symbol =
        { michi: 'Milestone', sa: 'CircleParking', camp: 'TentTree', other: 'Moon' }[s.category] || 'Van'
      const m = marker(
        s,
        '<button data-pin="' +
          esc(s.id) +
          '" class="map-tag">' +
          icon(symbol, 19) +
          '<span>' +
          esc(label) +
          '</span></button>',
        'tagholder',
        () => onPin(s.id),
        s.name + ' · ' + (hasPrice ? label + ' 起' : categories[s.category]),
        current ? 1400 : 100,
      )
      const el = m.getElement().firstElementChild
      which.set(s.id, el)
      el.onmouseenter = () => cb.hover(s.id)
      el.onmouseleave = () => cb.hover(null)
      shiftMarker(m)
    }
    if (selected || mode === 'plan') sites.forEach(addCamp)
    else
      for (const g of groupsFor(map, sites)) {
        const n = g.sites.length
        if (n === 1) {
          addCamp(g.sites[0])
          continue
        }
        const center = map.containerPointToLatLng([g.totalX / n, g.totalY / n])
        const style = n >= 100 ? 'big' : n >= 10 ? 'medium' : 'small'
        const title =
          n +
          ' 个地点，点击展开。' +
          g.sites
            .slice(0, 3)
            .map((s) => s.name)
            .join('、') +
          (n > 3 ? '等' : '')
        const m = marker(
          center,
          '<button class="map-group ' + style + '">' + n.toLocaleString('en-US') + '</button>',
          'groupholder',
          () => zoomGroup(g.sites),
          title,
          200,
        )
        const el = m.getElement().firstElementChild
        for (const s of g.sites) which.set(s.id, el)
        shiftMarker(m, 'group')
      }
    highlight(focused)
    if (points)
      for (const p of points) {
        if (p.boundsOnly || !bounds.contains(p)) continue
        const title = p.num ? '第 ' + p.num + ' 站，' + p.name : p.name
        const m = marker(
          p,
          '<button class="spoint ' +
            esc(p.kind) +
            (p.active ? ' active' : '') +
            '">' +
            (p.num ? esc(p.num) : icon(p.ico, 16)) +
            '</button>',
          'point',
          () => p.act(),
          title,
          p.active ? 1900 : 600,
        )
        pointButtons.set(p.idx, m.getElement().firstElementChild)
        shiftMarker(m, 'point')
      }
    placeLabels()
  }
  function setExtent(bounds, cap) {
    const size = map.getSize()
    if (!size.x || !size.y || !bounds.isValid()) return
    const avail = Math.min(size.x, size.y)
    const pad = avail < 410 ? [49, 55] : [66, 74]
    map.fitBounds(bounds, { padding: pad, maxZoom: cap, animate: false })
  }
  function national() {
    resetWheel()
    setExtent(japan, 8)
    framing = 'national'
  }
  function fit() {
    resetWheel()
    fitContent()
    framing = 'fit'
  }
  function fitContent() {
    if (!cfg) return
    const size = map.getSize()
    if (!size.x || !size.y) return
    const { points = [], selected } = cfg
    if ((cfg.localView && !selected && mode !== 'plan') || (!sites.length && !points.length)) {
      const zoom = Math.min(9, Math.max(8, 8.5 + Math.log2(Math.min(size.x, size.y) / 640)))
      map.setView(home, zoom, { animate: false })
      return
    }
    // In plan mode the caller supplies an optional bounds-only home point to
    // switch from the destination's local loop to the whole trip.
    const b = L.latLngBounds([...sites, ...points.filter(valid)])
    setExtent(b, selected ? 13 : sites.length === 1 ? 11 : 12)
  }
  // A moveend or resize may queue a redraw between down and up. Replacing
  // the native button then loses the click, including touch-generated clicks.
  let pending = 0,
    pressed = null,
    deferred = false
  map.getContainer().addEventListener(
    'pointerdown',
    (e) => {
      if (e.isPrimary && e.button === 0 && e.target.closest('button')) pressed = e.pointerId
    },
    true,
  )
  function release(e) {
    if (pressed === null || (e.type !== 'blur' && e.pointerId !== pressed)) return
    pressed = null
    if (deferred) refresh()
  }
  window.addEventListener('pointerup', release, true)
  window.addEventListener('pointercancel', release, true)
  window.addEventListener('blur', release)
  function refresh() {
    if (pending) return
    pending = requestAnimationFrame(() => {
      pending = 0
      deferred = pressed !== null
      if (!deferred) redraw()
    })
  }
  map.on('moveend', refresh)
  map.on('dragstart zoomstart', () => {
    framing = 'manual'
  })
  map.on('zoomend', () => cb.onZoom(map.getZoom()))
  function zoomTo(z) {
    resetWheel()
    map.setZoom(clampZoom(z), { animate: false })
  }
  let last = 0
  const resize = new ResizeObserver(() => {
    cancelAnimationFrame(last)
    last = requestAnimationFrame(() => {
      const el = map.getContainer()
      if (!el.clientWidth || !el.clientHeight) return
      map.invalidateSize({ pan: true, animate: false })
      if (!picker && framing === 'national') national()
      else if (!picker && framing === 'fit') fit()
      refresh()
    })
  })
  resize.observe(map.getContainer())
  return {
    show(opts, reset = true) {
      cfg = opts
      home = opts.home
      mode = opts.mode
      sites = opts.all.filter(valid)
      focused = null
      if (reset) fit()
      refresh()
    },
    highlight,
    selectPoint,
    national,
    fit,
    beginPick(p, fn) {
      resetWheel()
      picker = fn
      map.invalidateSize({ pan: true, animate: false })
      map.setView(p, 12, { animate: false })
      refresh()
    },
    finishPick() {
      picker = null
    },
    position() {
      return map.getCenter()
    },
    zoom: (n) => zoomTo(map.getZoom() + n),
    zoomTo,
    level: () => map.getZoom(),
    center(p, z) {
      resetWheel()
      framing = 'manual'
      map.setView(p, z ?? map.getZoom(), { animate: false })
    },
    adjust() {
      map.invalidateSize({ pan: false })
      refresh()
    },
  }
}
