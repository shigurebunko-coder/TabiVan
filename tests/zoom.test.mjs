import test from 'node:test'
import assert from 'node:assert/strict'
import { bindZoom, maxZoom, minZoom, snapZoom, wheelLevels } from '../src/zoom.js'

test('wheel, trackpad and pinch keep a consistent direction and limit large jumps', () => {
  assert.equal(wheelLevels({ deltaY: -100, deltaMode: 0 }), 1)
  assert.equal(wheelLevels({ deltaY: 3, deltaMode: 1 }), -1)
  assert.equal(wheelLevels({ deltaY: 1, deltaMode: 2 }), -1)
  assert.equal(wheelLevels({ deltaY: 45, deltaX: 80 }), 0)
  assert.equal(wheelLevels({ deltaY: 120, shiftKey: true }), 0)
  assert.equal(wheelLevels({ deltaY: -700 }), 1.25)
  assert.equal(wheelLevels({ deltaY: -100 * Math.LN2, ctrlKey: true }), 1)
  assert.equal(snapZoom(0), minZoom)
  assert.equal(snapZoom(20), maxZoom)
})

test('small trackpad movements accumulate around the cursor and pending zoom can be cancelled', (t) => {
  const el = new EventTarget(),
    point = { x: 250, y: 175 }
  let level = 11,
    frame = null
  const moves = []
  t.after(() => {
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  globalThis.requestAnimationFrame = (fn) => {
    frame = fn
    return 1
  }
  globalThis.cancelAnimationFrame = () => {
    frame = null
  }
  const reset = bindZoom({
    getContainer: () => el,
    getZoom: () => level,
    mouseEventToContainerPoint: () => point,
    setZoomAround: (anchor, z) => {
      moves.push([anchor, z])
      level = z
    },
  })
  function wheel(deltaY) {
    const e = Object.assign(new Event('wheel', { cancelable: true }), { deltaY, deltaMode: 0 })
    el.dispatchEvent(e)
    assert.ok(e.defaultPrevented)
  }
  for (let i = 0; i < 5; i++) {
    wheel(-5)
    frame()
  }
  assert.deepEqual(moves, [
    [point, 11.125],
    [point, 11.25],
  ])
  wheel(-100)
  wheel(-100)
  frame()
  assert.equal(level, 13.25)
  wheel(-50)
  reset()
  assert.equal(frame, null)
  level = 8
  wheel(100)
  frame()
  assert.equal(level, 7)
})
