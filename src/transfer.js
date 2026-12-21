import { canonical } from './reconcile.js'

// This format intentionally excludes device notes, travel profile, account
// information and the revision protocol. Import is a union, never a restore.
export const format = 'tabivan-1'
export function validTripData(data, site) {
  const { plans, favorites } = data ?? {}
  if (
    !Array.isArray(plans) ||
    !Array.isArray(favorites) ||
    !favorites.every((id) => typeof id === 'string' && site(id))
  )
    return false
  const validPlan = (p, prior = false) => {
    const place = site(p?.id)
    if (
      !place ||
      !Number.isSafeInteger(p.key) ||
      p.key <= 0 ||
      !/^\d{4}-\d\d-\d\d$/.test(p.date) ||
      !Number.isFinite(Date.parse(p.date))
    )
      return false
    if (!Number.isFinite(p.depart) || !Number.isFinite(p.returnBy) || !Array.isArray(p.locked))
      return false
    if (p.depart2 != null && !Number.isFinite(p.depart2)) return false
    const stops = p.stops ?? place.spots
    if (
      !Array.isArray(stops) ||
      !stops.every(
        (q) =>
          q &&
          ['food', 'bath', 'view', 'shop'].includes(q.kind) &&
          typeof q.name === 'string' &&
          Number.isFinite(q.lat) &&
          Number.isFinite(q.lng) &&
          (q.minutes == null || Number.isFinite(q.minutes)) &&
          (q.duration == null || Number.isFinite(q.duration)) &&
          (q.hours == null || typeof q.hours === 'string') &&
          (q.url == null || typeof q.url === 'string'),
      )
    )
      return false
    if (
      !Array.isArray(p.days) ||
      p.days.length !== 2 ||
      !p.days.every(
        (d) =>
          Array.isArray(d) &&
          d.every((idx) => Number.isSafeInteger(idx) && idx >= 1 && idx < stops.length + 2),
      )
    )
      return false
    return !p.previousVersion || (!prior && validPlan(p.previousVersion, true))
  }
  return (
    plans.every((p) => validPlan(p)) &&
    new Set(plans.map((p) => p.key)).size === plans.length &&
    new Set(favorites).size === favorites.length
  )
}
export function importData(text, current, site) {
  const parsed = JSON.parse(text)
  if (parsed?.format !== format || !validTripData(parsed, site)) throw new Error('invalid')
  // Independently generated trips have different local keys. Only coalesce
  // equal live itineraries. Never replace an edit or a newer saved history.
  const fingerprint = ({ key, previousVersion, ...trip }) => canonical(trip)
  const existing = new Map(current.plans.map((p) => [p.key, p]))
  const matches = new Map(current.plans.map((p) => [fingerprint(p), p.key]))
  const added = []
  for (const incoming of parsed.plans) {
    const signature = fingerprint(incoming)
    const key = existing.has(incoming.key) ? incoming.key : matches.get(signature)
    if (key === undefined) {
      added.push(incoming.key)
      existing.set(incoming.key, incoming)
      matches.set(signature, incoming.key)
      continue
    }
    const saved = existing.get(key)
    const prior = incoming.previousVersion
    if (!saved.previousVersion && prior && prior.id === saved.id && fingerprint(saved) === signature) {
      existing.set(key, { ...saved, previousVersion: { ...prior, key } })
    }
  }
  return {
    plans: [...added.map((key) => existing.get(key)), ...current.plans.map((p) => existing.get(p.key))],
    favorites: [...new Set([...current.favorites, ...parsed.favorites])],
  }
}
