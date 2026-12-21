// A registration alone does not guarantee the trip is available offline.
// Confirm that the active worker can read the complete application cache.
function activated(registration) {
  if (registration.active) return Promise.resolve(registration.active)
  const worker = registration.installing || registration.waiting
  if (!worker) return Promise.reject(new Error('No worker installed'))
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      worker.removeEventListener('statechange', changed)
      reject(new Error('Offline installation timeout'))
    }, 180000)
    const changed = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return
      clearTimeout(timeout)
      worker.removeEventListener('statechange', changed)
      if (worker.state === 'activated') resolve(worker)
      else reject(new Error('Offline installation failed'))
    }
    worker.addEventListener('statechange', changed)
    changed()
  })
}

function prepare(worker) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const timeout = setTimeout(() => {
      port1.close()
      reject(new Error('Offline cache timeout'))
    }, 120000)
    port1.onmessage = (event) => {
      clearTimeout(timeout)
      port1.close()
      resolve(event.data === 'ready' ? 'ready' : 'error')
    }
    try {
      worker.postMessage('tabivan:prepare', [port2])
    } catch (error) {
      clearTimeout(timeout)
      port1.close()
      reject(error)
    }
  })
}

export function startOffline(onChange) {
  if (
    !/^https?:$/.test(location.protocol) ||
    !window.isSecureContext ||
    !('serviceWorker' in navigator)
  ) {
    onChange('unsupported')
    return
  }
  let workers
  try {
    workers = navigator.serviceWorker
  } catch {
    onChange('unsupported')
    return
  }
  const scope = new URL('./', location.href).href
  const script = new URL('sw.js', scope).href
  let checking = false,
    lastCheck = 0,
    state
  function report(next) {
    if (state !== next) {
      state = next
      onChange(next)
    }
  }
  async function check() {
    if (checking) return
    checking = true
    lastCheck = Date.now()
    if (state !== 'ready') report('loading')
    try {
      let registration = await workers.getRegistration(scope)
      if (registration?.active?.scriptURL !== script) {
        registration = await workers.register(script, { scope, updateViaCache: 'none' })
      } else if (navigator.onLine) {
        // A failed update leaves the last successful release usable.
        registration.update().catch(() => {})
      }
      report(await prepare(await activated(registration)))
    } catch (error) {
      report(error.name === 'SecurityError' ? 'unsupported' : 'error')
    } finally {
      checking = false
    }
  }
  const resume = () => {
    if (!document.hidden && (state === 'error' || Date.now() - lastCheck > 300000)) check()
  }
  window.addEventListener('online', check)
  document.addEventListener('visibilitychange', resume)
  workers.addEventListener('controllerchange', check)
  check()
  return () => {
    window.removeEventListener('online', check)
    document.removeEventListener('visibilitychange', resume)
    workers.removeEventListener('controllerchange', check)
  }
}
