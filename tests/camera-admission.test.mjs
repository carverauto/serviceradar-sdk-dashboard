import assert from "node:assert/strict"
import test from "node:test"

import {createLiveAdmission} from "../src/camera-admission.js"

function manualTimers() {
  const pending = new Map()
  let next = 0
  return {
    setTimer(fn) {
      next += 1
      pending.set(next, fn)
      return next
    },
    clearTimer(id) {
      pending.delete(id)
    },
    fireAll() {
      const due = [...pending.values()]
      pending.clear()
      for (const fn of due) fn()
    },
    get size() {
      return pending.size
    },
  }
}

const tiles = (count, ineligible = []) =>
  Array.from({length: count}, (_, index) => ({key: `t${index}`, eligible: !ineligible.includes(index)}))

function admission(limit, timers = manualTimers()) {
  const controller = createLiveAdmission({
    limit,
    graceMs: 1000,
    setTimer: (fn) => timers.setTimer(fn),
    clearTimer: (id) => timers.clearTimer(id),
  })
  return {controller, timers}
}

const sorted = (set) => [...set].sort()

test("admits visible eligible tiles in page order up to the budget", () => {
  const {controller} = admission(3)
  controller.setTiles(tiles(6, [1]))
  for (let index = 0; index < 6; index += 1) controller.setVisible(`t${index}`, true)

  assert.deepEqual(sorted(controller.live()), ["t0", "t2", "t3"])
})

test("a tile that leaves the screen keeps its slot for the grace period, then yields it", () => {
  const {controller, timers} = admission(2)
  controller.setTiles(tiles(3))
  for (const key of ["t0", "t1", "t2"]) controller.setVisible(key, true)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"])

  controller.setVisible("t0", false)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"], "still within grace")

  timers.fireAll()
  assert.deepEqual(sorted(controller.live()), ["t1", "t2"])
})

test("returning to the screen within the grace period cancels the release", () => {
  const {controller, timers} = admission(1)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)

  controller.setVisible("t0", false)
  controller.setVisible("t0", true)
  assert.equal(timers.size, 0)
  assert.deepEqual(sorted(controller.live()), ["t0"])
})

test("promoting a poster tile demotes the least recently focused live tile", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(3))
  for (const key of ["t0", "t1", "t2"]) controller.setVisible(key, true)

  controller.promote("t0")
  controller.promote("t2")
  assert.deepEqual(sorted(controller.live()), ["t0", "t2"])

  controller.promote("t1")
  assert.deepEqual(sorted(controller.live()), ["t1", "t2"])
})

test("promotion never admits an ineligible or off-screen tile, or exceeds a zero budget", () => {
  const {controller} = admission(1)
  controller.setTiles(tiles(3, [1]))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)

  controller.promote("t1")
  controller.promote("t2")
  assert.deepEqual(sorted(controller.live()), ["t0"])

  controller.setLimit(0)
  controller.promote("t0")
  assert.deepEqual(sorted(controller.live()), [])
})

test("lowering the budget demotes, and a new page drops tiles that left it", () => {
  const {controller, timers} = admission(3)
  controller.setTiles(tiles(3))
  for (const key of ["t0", "t1", "t2"]) controller.setVisible(key, true)
  controller.promote("t0")

  controller.setLimit(1)
  assert.deepEqual(sorted(controller.live()), ["t0"])

  controller.setVisible("t0", false)
  controller.setTiles([{key: "n0", eligible: true}])
  controller.setVisible("n0", true)
  assert.equal(timers.size, 0, "grace timers of tiles that left the page are cancelled")
  assert.deepEqual(sorted(controller.live()), ["n0"])
})
