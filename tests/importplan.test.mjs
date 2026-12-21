import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, leg, schedule } from '../src/planner.js'

const base = {
  id: 'test',
  imported: true,
  category: 'rv',
  name: '测试泊点',
  lat: 36.42,
  lng: 140.3,
  checkin: '',
  checkout: '',
  spots: [],
}
const spot = (kind, minutes, extra = {}) => ({
  kind,
  name: kind + minutes,
  lat: base.lat + minutes / 300,
  lng: base.lng + minutes / 300,
  minutes,
  ...extra,
})
const kinds = (s, path) => path.map((idx) => s.spots[idx - 2]?.kind ?? 'site')

test('imported itineraries still work with zero nearby results', () => {
  for (const category of ['rv', 'camp', 'other', 'michi', 'sa']) {
    const s = { ...base, category }
    const plan = initial(s)
    assert.deepEqual(plan.days, [[1], []])
    assert.deepEqual(plan.locked, [1])
    assert.equal(plan.booked, false)
    const { days, warnings } = schedule(s, plan)
    assert.deepEqual(
      days.map((path) => path.map((r) => r.idx)),
      [
        [0, 1],
        [1, 0],
      ],
    )
    assert.deepEqual(warnings, [])
    const note = days[0].at(-1).note
    assert.doesNotMatch(note, /办理入住|已订|休息过夜/)
    assert.match(note, category === 'sa' || category === 'michi' ? /计划在此过夜/ : /现场规定/)
  }
})

test('local lunches, sights, shopping and a bath without repeat visits', () => {
  const s = {
    ...base,
    spots: ['food', 'view', 'bath', 'shop', 'view', 'food'].map((k, i) => spot(k, i + 3)),
  }
  const copy = JSON.stringify(s)
  const plan = initial(s)
  assert.equal(copy, JSON.stringify(s))
  assert.deepEqual(kinds(s, plan.days[0]).sort(), ['bath', 'food', 'shop', 'site', 'view'])
  assert.deepEqual(kinds(s, plan.days[1]), ['view', 'food'])
  assert.equal(plan.days[0].at(-1), 1)
  assert.equal(new Set(plan.days.flat()).size, plan.days.flat().length)
  const result = schedule(s, plan)
  assert.deepEqual(result.warnings, [])
  assert.ok(result.days.flat().every((row) => !/晚餐$/.test(row.note)))
  assert.equal(leg(s, 1, 2).min, 3)
  assert.equal(leg(s, 2, 1).min, 3)
})

test('one nearby stop works alone, distant detours and impossible slots are skipped', () => {
  for (const kind of ['bath', 'shop', 'view', 'food']) {
    const s = { ...base, spots: [spot(kind, 3), spot(kind, 50)] }
    assert.deepEqual(initial(s).days, [[2, 1], []])
  }
  const s = { ...base, spots: [spot('food', 4, { end: '09:00' }), spot('bath', 5, { end: '07:00' })] }
  assert.deepEqual(initial(s).days, [[1], []])
})

test('a shower is noted on the overnight row, while nearby and foot baths do not imply an on-site shower', () => {
  const night = (s) => schedule(s, initial(s)).days[0].at(-1)
  const shower = { ...base, features: ['淋浴'] }
  assert.match(night(shower).note, /泊点标注有淋浴.*建议.*洗澡.*确认/)
  const foot = { ...base, features: ['温泉'], spots: [spot('bath', 0, { name: '道の駅 足湯' })] }
  assert.deepEqual(initial(foot).days, [[1], []])
  assert.match(night(foot).note, /晚间洗浴待确认/)
  const nearby = { ...base, features: ['温泉'], spots: [spot('bath', 3, { name: '邻近温泉' })] }
  assert.doesNotMatch(night(nearby).note, /泊点内有/)
  const local = { ...base, spots: [spot('bath', 0, { name: '园内温泉', hours: '7f:0800-2100' })] }
  assert.match(night(local).note, /泊点内有园内温泉，已安排洗浴/)
})

test('long drives avoid uncertain night visits and flag both midnight crossings', () => {
  const s = { ...base, spots: ['food', 'bath', 'view', 'shop'].map((k, i) => spot(k, i + 2)) }
  const far = { id: 'far', lat: 26.212, lng: 127.68, name: '那霸市' }
  const plan = initial(s, far)
  assert.deepEqual(plan.days, [[1], []])
  const result = schedule(s, plan, far)
  assert.equal(result.warnings.filter((w) => w.includes('已跨到次日')).length, 2)
  const edited = schedule(s, { ...plan, depart: 1020, days: [[2, 1], []] })
  assert.match(edited.days[0][1].note, /请确认营业时间/)
})
