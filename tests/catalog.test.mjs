import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseCatalog, directory, alongRoute } from '../src/catalog.js'
import { combineLibraries } from '../src/library.js'
import { lookup, searchablePlaces, skillText } from '../src/stops.js'
import { initial, schedule, onSite } from '../src/planner.js'
import { isBreak, mealType } from '../src/meals.js'
import { origins, url } from '../src/util.js'
import { validTripData, importData, format } from '../src/transfer.js'

const read = (name) =>
  JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url), 'utf8'))
const demo = parseCatalog(read('demo'))
const example = parseCatalog(read('example'))
const all = directory(demo.sites)
const home = origins[0]
const day = '2030-06-08'
const custom = {
  id: 'personal',
  name: 'My campsite',
  pref: '千葉県',
  category: 'rv',
  lat: 35.5,
  lng: 140.2,
}
const parseOne = (site) => parseCatalog({ sites: [site] })

test('the distributed catalog contains only fictional trips without navigation links', () => {
  assert.equal(all.length, 8)
  const places = all.flatMap((s) => s.spots)
  assert.equal(places.length, 72)
  for (const p of [...all, ...places]) {
    assert.equal(p.demo, true)
    assert.equal(url(p), '')
    assert.equal(p.url, undefined)
  }
})

test('each demo weekend has two real meal slots for lunch, a cafe, an on-site dinner and an evening bath', () => {
  const cafes = all.flatMap((s) => s.spots.filter(isBreak))
  for (const origin of all) {
    const s = alongRoute(origin, home, cafes)
    const plan = initial(s, home, day)
    const timeline = schedule(s, plan, home)
    assert.deepEqual(timeline.warnings, [], s.id)
    const [first, second] = timeline.days
    const stop = (row) => s.spots[row.idx - 2]
    for (const rows of [first, second]) {
      const lunch = rows.find((r) => r.meal === 'lunch')
      assert.ok(lunch, s.id)
      assert.equal(mealType(stop(lunch)), 'main')
    }
    assert.ok(
      timeline.days.flat().some((r) => r.coffee && isBreak(stop(r))),
      s.id,
    )
    const dinner = first.find((r) => r.meal === 'dinner')
    assert.ok(dinner && onSite(s, stop(dinner)), s.id)
    assert.ok(
      first.some((r) => r.begin >= dinner.leave && stop(r)?.kind === 'bath'),
      s.id,
    )
    assert.match(skillText(s, { ...plan, date: day }, home, timeline), /虚构/)
  }
})

test('the downloadable example extends the demo once and survives backup round trips', () => {
  const added = combineLibraries(demo, example)
  assert.equal(added.added, 1)
  assert.equal(combineLibraries(added, example).added, 0)
  const sites = directory(added.sites)
  const s = sites.at(-1)
  assert.equal(s.spots.length, 7)
  const find = (id) => sites.find((p) => p.id === id)
  const plan = { ...initial(s, home, day), origin: home.id, date: day, key: 42, stops: s.spots }
  const data = { plans: [plan], favorites: [s.id] }
  assert.equal(validTripData(data, find), true)
  const saved = JSON.stringify({ format, ...data })
  const restored = importData(saved, { plans: [], favorites: [] }, find)
  assert.deepEqual(restored, JSON.parse(JSON.stringify(data)))
  assert.throws(() =>
    importData(saved, { plans: [], favorites: [] }, (id) => all.find((s) => s.id === id)),
  )
})

test('a minimal custom site plans with no stops and excludes fictional suggestions', () => {
  const [s] = directory(parseOne(custom).sites)
  assert.equal(s.demo, false)
  assert.ok(url(s).startsWith('https://'))
  assert.deepEqual(initial(s, home, day).days, [[1], []])
  const search = searchablePlaces({ poi: all.flatMap((p) => p.spots) }, all)
  assert.deepEqual(lookup(search, all[0].spots[0].name, s), [])
  assert.equal(
    alongRoute(
      s,
      home,
      all.flatMap((p) => p.spots),
    ),
    s,
  )
})

test('invalid IDs, coordinates, URLs, feature shapes and opening hours are rejected', () => {
  const stop = { name: 'Cafe', kind: 'food', lat: 35.4, lng: 140 }
  for (const change of [
    { id: 'constructor' },
    { id: '<a>' },
    { lat: NaN },
    { lng: 190 },
    { url: 'javascript:void(0)' },
    { url: 'https://name:pass@example.org' },
    { category: 'invalid' },
    { features: [{}] },
    { cover: '../file' },
    { spots: [{ ...stop, end: '16:90' }] },
    { spots: [{ ...stop, closedDays: [7] }] },
  ]) {
    assert.throws(() => parseOne({ ...custom, ...change }))
  }
  assert.throws(() => parseCatalog({ sites: [custom, custom] }))
  const safe = parseOne({ ...custom, idx: 2, onclick: 'ignored', spots: [{ ...stop, verified: true }] })
  assert.equal(safe.sites[0].onclick, undefined)
  assert.equal(safe.sites[0].spots[0].verified, undefined)
})
