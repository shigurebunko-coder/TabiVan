export const minZoom = 3.75,
  maxZoom = 18,
  zoomStep = 0.125
export const clampZoom = (z) => Math.min(maxZoom, Math.max(minZoom, z))
export const snapZoom = (z) => clampZoom(Math.round(z / zoomStep) * zoomStep)

// Pixel deltas already describe CSS pixels. Dividing them by screen density
// makes a high-resolution trackpad much less responsive than a mouse.
export function wheelLevels({ deltaMode, deltaY, deltaX = 0, ctrlKey = false, shiftKey = false }) {
  if (!deltaY || shiftKey || Math.abs(deltaX) > Math.abs(deltaY)) return 0
  const unit = deltaMode === 1 ? 3 : deltaMode === 2 ? 1 : ctrlKey ? 100 * Math.LN2 : 100
  return Math.max(-1.25, Math.min(1.25, -deltaY / unit))
}

export function bindZoom(map) {
  const el = map.getContainer()
  let target = map.getZoom(),
    anchor,
    frame = 0,
    last = -Infinity
  function reset() {
    cancelAnimationFrame(frame)
    frame = 0
    last = -Infinity
  }
  function queue(point, level) {
    anchor = point
    target = clampZoom(level)
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const next = snapZoom(target)
      if (next !== map.getZoom()) map.setZoomAround(anchor, next, { animate: false })
    })
  }
  el.addEventListener(
    'wheel',
    (e) => {
      const amount = wheelLevels(e)
      if (!amount) return
      e.preventDefault()
      // Keep fractional motion between frames, but discard leftover momentum
      // when a fresh gesture starts.
      if (e.timeStamp - last > 180 && !frame) target = map.getZoom()
      last = e.timeStamp
      queue(map.mouseEventToContainerPoint(e), target + amount)
    },
    { passive: false },
  )
  // Desktop WebKit exposes trackpad pinch as a gesture instead of ctrl+wheel.
  // Leave touchscreens to Leaflet's native two-finger handling.
  if (!navigator.maxTouchPoints) {
    let start
    el.addEventListener(
      'gesturestart',
      (e) => {
        e.preventDefault()
        reset()
        start = map.getZoom()
      },
      { passive: false },
    )
    el.addEventListener(
      'gesturechange',
      (e) => {
        if (start == null || !(e.scale > 0)) return
        e.preventDefault()
        queue(map.mouseEventToContainerPoint(e), start + Math.log2(e.scale))
      },
      { passive: false },
    )
    el.addEventListener('gestureend', () => {
      start = null
    })
  }
  el.addEventListener('pointerdown', reset, true)
  el.addEventListener('keydown', reset)
  return reset
}
