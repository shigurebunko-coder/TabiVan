import { reconcile, sameSnapshot } from './reconcile.js'

export const vaultKey = 'tabivan-open-vault-v1'
const empty = () => ({ plans: [], favorites: [] })
const clone = (x) => JSON.parse(JSON.stringify(x))
const dataOf = ({ plans, favorites }) => ({ plans, favorites })
const failure = (code) => Object.assign(new Error(code), { code })

// Store a complete offline view, with the last accepted version only while
// there are unsent edits. A single localStorage write also commits deletions.
export function createVault({ storage, validate, send = fetch, changed = () => {} }) {
  function read() {
    const raw = storage.getItem(vaultKey)
    if (!raw) return { revision: 0, owner: null, current: empty() }
    const record = JSON.parse(raw)
    if (
      !validate(record.current) ||
      (record.base && !validate(record.base)) ||
      !Number.isSafeInteger(record.revision)
    )
      throw failure('invalid')
    return record
  }
  function commit(owner, revision, current, base) {
    const record = { owner, revision, current }
    if (!sameSnapshot(current, base)) record.base = base
    try {
      storage.setItem(vaultKey, JSON.stringify(record))
    } catch {
      throw failure('storage')
    }
    return record
  }
  function edit(previous, next) {
    const state = read()
    // A second tab might have saved between the last paint and this event.
    if (!validate(next)) throw failure('invalid')
    const merged = reconcile(previous, next, state.current)
    commit(state.owner, state.revision, dataOf(merged), state.base || state.current)
    return merged
  }
  async function api(path, params = {}) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25000)
    try {
      const response = await send(path, {
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'manual',
        signal: controller.signal,
        ...params,
      })
      if (response.status === 409) throw failure('stale')
      if (
        [401, 403].includes(response.status) ||
        response.type === 'opaqueredirect' ||
        response.headers.get('content-type')?.includes('text/html')
      )
        throw failure('auth')
      if (response.status === 413) throw failure('large')
      if (!response.ok) throw failure('unavailable')
      const result = await response.json()
      if (!result.owner || !Number.isSafeInteger(result.revision) || result.revision < 0)
        throw failure('invalid')
      return result
    } finally {
      clearTimeout(timer)
    }
  }
  async function sync() {
    for (let attempt = 0; attempt < 5; attempt++) {
      const before = read()
      const fetched = await api('/api/sync?since=' + before.revision)
      if (before.owner && before.owner !== fetched.owner) throw failure('account')
      if (fetched.revision < before.revision) throw failure('stale')
      const base = before.base || before.current
      const remote = fetched.revision === before.revision ? base : fetched.data
      if (!validate(remote)) throw failure('invalid')
      if (!before.base && before.owner && before.revision === fetched.revision) return
      const merged = reconcile(base, before.current, remote)
      const snapshot = dataOf(merged)
      let revision = fetched.revision
      if (!sameSnapshot(snapshot, remote)) {
        let saved
        try {
          saved = await api('/api/sync', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ owner: fetched.owner, revision, data: snapshot }),
          })
        } catch (e) {
          if (e.code === 'stale') continue
          throw e
        }
        if (saved.owner !== fetched.owner || saved.revision !== revision + 1) throw failure('invalid')
        revision = saved.revision
      }
      const latest = read()
      if (latest.revision !== before.revision || latest.owner !== before.owner) continue
      // Keep edits made during either network round trip, even when the
      // change was removing a favorite while its addition was in flight.
      const result = reconcile(before.current, latest.current, snapshot)
      const state = commit(fetched.owner, revision, dataOf(result), snapshot)
      changed(clone(state.current), merged.conflicts + result.conflicts)
      if (!state.base) return
    }
    throw failure('stale')
  }
  // Explicit verification downloads a fresh copy without the automatic
  // revision shortcut. A mismatch leaves the local data and queue intact.
  async function verify() {
    const remote = await api('/api/sync')
    const local = read()
    if (local.owner !== remote.owner) throw failure('account')
    if (local.base || local.revision !== remote.revision) throw failure('stale')
    if (!validate(remote.data) || !sameSnapshot(local.current, remote.data)) throw failure('mismatch')
    return { trips: remote.data.plans.length, favorites: remote.data.favorites.length }
  }
  return { read, edit, sync, verify }
}

export function watchVault(vault, status, onOtherTab) {
  let busy = false,
    queued = false,
    timer,
    checkRequested = false
  const run = async () => {
    clearTimeout(timer)
    timer = null
    if (busy) {
      queued = true
      return
    }
    if (!navigator.onLine) {
      status('offline')
      return
    }
    busy = true
    try {
      const check = checkRequested
      checkRequested = false
      if (check || vault.read().base) status('syncing')
      await vault.sync()
      if (check) status('synced', await vault.verify())
      else status('synced')
    } catch (e) {
      status(navigator.onLine ? e.code || 'unavailable' : 'offline')
    } finally {
      busy = false
      if (queued) {
        queued = false
        timer = setTimeout(run, 100)
      }
    }
  }
  const soon = () => {
    clearTimeout(timer)
    status(navigator.onLine ? 'pending' : 'offline')
    timer = setTimeout(run, 260)
  }
  window.addEventListener('storage', (e) => {
    if (e.key === vaultKey) {
      onOtherTab()
      run()
    }
  })
  for (const name of ['online', 'pageshow', 'focus']) window.addEventListener(name, run)
  window.addEventListener('offline', () => status('offline'))
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || timer) run()
  })
  setInterval(() => {
    if (!document.hidden) run()
  }, 20000)
  run()
  return {
    soon,
    run,
    verify() {
      checkRequested = true
      return run()
    },
  }
}
