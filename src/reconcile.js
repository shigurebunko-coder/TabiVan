// Compare the persisted form. Stop order matters inside a plan, property order
// and optional fields dropped by JSON serialization do not.
export const canonical = (plan) =>
  JSON.stringify(plan, (_, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, v[k]]),
    )
  })
const equal = (a, b) =>
  a === b ||
  (!!a &&
    !!b &&
    a.key === b.key &&
    (JSON.stringify(a) === JSON.stringify(b) || canonical(a) === canonical(b)))
const byKey = (plans) => new Map(plans.map((p) => [p.key, p]))

export function sameSnapshot(a, b) {
  if (a.plans.length !== b.plans.length) return false
  const left = new Set(a.favorites),
    right = new Set(b.favorites)
  if (left.size !== right.size || [...left].some((id) => !right.has(id))) return false
  const plans = byKey(b.plans)
  return a.plans.every((p) => equal(p, plans.get(p.key)))
}

// A lost response can cause the same two edits to be merged twice. Generate
// the same candidate ID, well outside the range used by Date.now(), and check
// the full contents before treating a matching ID as an existing copy.
function conflictCopy(plan, occupied) {
  const text = canonical(plan)
  let n = 2166136261
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619)
  for (; ; n++) {
    const key = 2 ** 52 + (n >>> 0)
    const copy = { ...plan, key, conflictCopy: true }
    if (!occupied.has(key)) return copy
    if (equal(occupied.get(key), copy)) return null
  }
}

export function reconcile(base, local, remote) {
  const before = byKey(base.plans),
    here = byKey(local.plans),
    result = byKey(remote.plans)
  const added = [],
    pending = []
  let conflicts = 0
  // Start with the remote order and apply only local changes. If a trip was
  // edited on one device and deleted on the other, keep the surviving edit.
  for (const [key, old] of before) {
    if (here.has(key) || !result.has(key)) continue
    if (equal(old, result.get(key))) result.delete(key)
    else conflicts++
  }
  for (const [key, plan] of here) {
    const old = before.get(key),
      other = result.get(key)
    if (equal(plan, old) || equal(plan, other)) continue
    if (!other) {
      if (old) conflicts++
      added.push(plan)
    } else if (equal(other, old)) {
      result.set(key, plan)
    } else {
      pending.push({ plan, index: added.length })
      added.push(null)
    }
  }
  // Only deduplicate against surviving plans. A copy from a previous conflict
  // can itself have been removed or edited in this round.
  if (pending.length) {
    const occupied = new Map(result)
    for (const p of added) if (p) occupied.set(p.key, p)
    for (const key of before.keys()) if (!occupied.has(key)) occupied.set(key, null)
    for (const { plan, index } of pending) {
      const copy = conflictCopy(plan, occupied)
      if (!copy) continue
      conflicts++
      added[index] = copy
      occupied.set(copy.key, copy)
    }
  }
  const prior = new Set(base.favorites),
    mine = new Set(local.favorites),
    theirs = new Set(remote.favorites)
  const favorites = [
    ...[...mine].filter((id) => !prior.has(id) && !theirs.has(id)),
    ...[...theirs].filter((id) => !prior.has(id) || mine.has(id)),
  ]
  // The itinerary editor mutates selected plans. Isolate it from all three
  // snapshots, particularly the base used to detect the next offline edit.
  const plans = JSON.parse(JSON.stringify([...added.filter(Boolean), ...result.values()]))
  return { plans, favorites, conflicts }
}
