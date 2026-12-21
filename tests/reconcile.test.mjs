import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcile, sameSnapshot } from '../src/reconcile.js'

const snap = (plans = [], favorites = []) => ({ plans, favorites })
const plan = (key, depart = 510) => ({
  key,
  id: 'fuji',
  depart,
  days: [
    [2, 3, 1],
    [4, 5],
  ],
  stops: [{ name: '茶屋', idx: 2 }],
})

test('a new device adopts saved trips and favorites without clearing the server', () => {
  const remote = snap([plan(2), plan(1)], ['a', 'b'])
  const result = reconcile(snap(), snap(), remote)
  assert.deepEqual(result, { ...remote, conflicts: 0 })
  result.plans[0].days[0].reverse()
  assert.deepEqual(remote.plans[0].days[0], [2, 3, 1])
  assert.deepEqual(reconcile(snap(), remote, snap()), { ...remote, conflicts: 0 })
})

test('merge additions, changes and removals from both devices, in remote order after new local trips', () => {
  const base = snap([plan(1), plan(2), plan(3), plan(4)], ['a', 'b', 'c'])
  const local = snap([plan(5), plan(1, 550), plan(2), plan(3)], ['a', 'c', 'd', 'd'])
  const remote = snap([plan(6), plan(2, 610), plan(1), plan(4)], ['b', 'c', 'e'])
  const merged = reconcile(base, local, remote)
  assert.deepEqual(merged, {
    plans: [plan(5), plan(6), plan(2, 610), plan(1, 550)],
    favorites: ['d', 'c', 'e'],
    conflicts: 0,
  })
  assert.ok(sameSnapshot(merged, reconcile(base, remote, local)))
  assert.deepEqual(reconcile(merged, merged, merged), merged)
  assert.deepEqual(reconcile(base, snap(), snap()), { ...snap(), conflicts: 0 })
})

test('identical edits converge even if plan object keys are reordered', () => {
  const a = plan(1, 600),
    b = { ...a, stops: [{ idx: 2, name: '茶屋' }], previousVersion: undefined }
  const local = snap([a, plan(2)], ['one', 'two']),
    remote = snap([plan(2), b], ['two', 'one'])
  assert.equal(sameSnapshot(local, remote), true)
  assert.equal(reconcile(snap([plan(1)]), local, remote).conflicts, 0)
  assert.equal(sameSnapshot(local, snap([a, plan(2)], ['three', 'two'])), false)
  assert.equal(sameSnapshot(local, snap([a], ['one', 'two'])), false)
  b.days = [
    [3, 2, 1],
    [4, 5],
  ]
  assert.equal(sameSnapshot(local, remote), false)
})

test('a delete racing with an edit keeps the edit on either side', () => {
  const base = snap([plan(1)]),
    edit = snap([plan(1, 600)])
  assert.deepEqual(reconcile(base, edit, snap()), { ...edit, conflicts: 1 })
  assert.deepEqual(reconcile(base, snap(), edit), { ...edit, conflicts: 1 })
  assert.deepEqual(reconcile(base, base, snap()), { ...snap(), conflicts: 0 })
  assert.deepEqual(reconcile(base, snap(), base), { ...snap(), conflicts: 0 })
})

test('two concurrent edits preserve the server original and create a single retry-safe local copy', () => {
  const base = snap([plan(1)]),
    local = snap([plan(1, 600)]),
    remote = snap([plan(1, 640)])
  const merged = reconcile(base, local, remote)
  const key = merged.plans[0].key
  assert.ok(key > 0 && key !== 1 && Number.isSafeInteger(key))
  assert.deepEqual(merged, {
    plans: [{ ...plan(key, 600), conflictCopy: true }, plan(1, 640)],
    favorites: [],
    conflicts: 1,
  })
  assert.deepEqual(reconcile(base, local, remote), merged)
  assert.deepEqual(reconcile(base, local, merged), { ...merged, conflicts: 0 })
  assert.deepEqual(reconcile(base, merged, remote), { ...merged, conflicts: 0 })
  assert.deepEqual(reconcile(snap(), local, remote), merged)
  const occupied = snap([plan(1, 640), plan(key, 620)])
  const collided = reconcile(base, local, occupied)
  assert.notEqual(collided.plans[0].key, key)
  assert.deepEqual(collided.plans.slice(1), occupied.plans)
  assert.deepEqual(reconcile(base, local, collided), { ...collided, conflicts: 0 })
})

test('a previously deleted conflict copy cannot suppress a new edit with the same content', () => {
  const local = snap([plan(1, 600)]),
    remote = snap([plan(1, 640)])
  const oldCopy = reconcile(snap(), local, remote).plans[0]
  const merged = reconcile(snap([plan(1), oldCopy]), local, remote)
  assert.equal(merged.plans.length, 2)
  assert.notEqual(merged.plans[0].key, oldCopy.key)
  assert.equal(merged.plans[0].depart, 600)
  assert.deepEqual(merged.plans[1], plan(1, 640))
})
