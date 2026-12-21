import test from 'node:test'
import assert from 'node:assert/strict'
import { format, importData } from '../src/transfer.js'

const site = (id) => ['lake', 'hill'].includes(id)
const backup = (...plans) => JSON.stringify({ format, plans, favorites: [] })
const trip = (key) => ({
  key,
  id: 'lake',
  origin: 'tokyo',
  date: '2030-06-08',
  depart: 720,
  depart2: 600,
  returnBy: 1080,
  locked: [1],
  days: [[2, 3, 1], []],
  stops: [
    { name: '喫茶店', kind: 'food', lat: 35.98, lng: 139.82 },
    { name: '温泉', kind: 'bath', lat: 35.99, lng: 139.81 },
  ],
})
const legacy = () => ({
  ...trip(10),
  previousVersion: { ...trip(10), depart: 690, days: [[3, 1], [2]] },
})

test('import attaches missing lake history to the private key, keeps favorites and adds hill once', () => {
  const saved = trip(20),
    old = legacy(),
    hill = { ...trip(11), id: 'hill' }
  const here = { plans: [saved], favorites: ['lake'] }
  const text = backup(old, hill)
  const merged = importData(text, here, site)
  assert.deepEqual(merged.favorites, ['lake'])
  assert.equal(merged.plans.length, 2)
  assert.deepEqual(
    merged.plans.find((p) => p.id === 'hill'),
    hill,
  )
  assert.deepEqual(
    merged.plans.find((p) => p.id === 'lake'),
    {
      ...trip(20),
      previousVersion: { ...old.previousVersion, key: 20 },
    },
  )
  const expected = structuredClone(merged)
  assert.deepEqual(importData(text, merged, site), expected)
})

test('different times or stop orders on the same date and at the same site remain independent trips', () => {
  for (const edit of [{ depart: 735 }, { days: [[3, 2, 1], []] }]) {
    const original = { ...trip(20), ...edit },
      old = legacy()
    const merged = importData(backup(old), { plans: [original], favorites: [] }, site)
    assert.equal(merged.plans.length, 2)
    assert.deepEqual(
      merged.plans.find((p) => p.key === 20),
      { ...trip(20), ...edit },
    )
    assert.deepEqual(
      merged.plans.find((p) => p.key === 10),
      old,
    )
  }
})

test('import never replaces an existing previous version of the private trip', () => {
  const saved = { ...trip(20), previousVersion: { ...trip(20), depart: 630 } }
  const before = structuredClone(saved)
  const merged = importData(backup(legacy()), { plans: [saved], favorites: ['lake'] }, site)
  assert.deepEqual(
    merged.plans.find((p) => p.key === 20),
    before,
  )
})
