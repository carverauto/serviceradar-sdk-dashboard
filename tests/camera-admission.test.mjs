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

test("with spare budget a tile that leaves the screen keeps its slot for the grace period, then yields it", () => {
  const {controller, timers} = admission(2)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)

  controller.setVisible("t0", false)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"], "still within grace")

  timers.fireAll()
  assert.deepEqual(sorted(controller.live()), ["t1"])
})

test("with a budget of one, scrolling from A to B makes B live at once", () => {
  const {controller, timers} = admission(1)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  assert.deepEqual(sorted(controller.live()), ["t0"])

  controller.setVisible("t1", true)
  controller.setVisible("t0", false)
  assert.deepEqual(sorted(controller.live()), ["t1"])
  assert.equal(timers.size, 0, "the released tile's grace timer is cancelled")
})

test("a visible tile waiting for a slot takes the least recently focused off-screen tile's", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(3))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)
  controller.promote("t1")
  controller.promote("t0")

  controller.setVisible("t0", false)
  controller.setVisible("t1", false)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"], "nothing is waiting, both keep their grace")

  controller.setVisible("t2", true)
  assert.deepEqual(sorted(controller.live()), ["t0", "t2"], "t1 was focused before t0")
})

test("returning to the screen within the grace period cancels the release", () => {
  const {controller, timers} = admission(2)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)

  controller.setVisible("t0", false)
  controller.setVisible("t0", true)
  assert.equal(timers.size, 0)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"])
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

test("with one of two sessions held elsewhere, clicking posters always swaps with the playing tile", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)
  controller.report("t0", "playing")
  controller.report("t1", "limited")
  assert.deepEqual(sorted(controller.live()), ["t0"], "the refused tile goes back to its poster")
  assert.equal(controller.full(), true)

  for (const key of ["t1", "t0", "t1"]) {
    controller.promote(key)
    assert.deepEqual(sorted(controller.live()), [key], `only ${key} holds a session`)
    controller.report(key, "playing")
  }
})

test("with every session held elsewhere, a click tries one tile", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)
  controller.report("t0", "limited")
  controller.report("t1", "limited")
  assert.deepEqual(sorted(controller.live()), [])

  controller.promote("t1")
  assert.deepEqual(sorted(controller.live()), ["t1"])
  controller.report("t1", "limited")
  assert.deepEqual(sorted(controller.live()), [])
})

test("a tile that ended without a session keeps showing but holds no slot and is never demoted", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(4))
  for (const key of ["t0", "t1", "t2", "t3"]) controller.setVisible(key, true)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"])

  controller.report("t0", "unauthorized")
  assert.deepEqual(sorted(controller.live()), ["t0", "t1", "t2"], "its slot goes to the next tile")

  controller.promote("t3")
  assert.deepEqual(sorted(controller.live()), ["t0", "t2", "t3"], "t1 yields, not the unauthorized t0")
})

test("nothing learned about one page's tiles carries over to the next", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)
  controller.report("t0", "unauthorized")
  controller.report("t1", "limited")

  controller.setTiles([{key: "n0", eligible: true}, {key: "n1", eligible: true}])
  controller.setVisible("n0", true)
  controller.setVisible("n1", true)
  assert.deepEqual(sorted(controller.live()), ["n0", "n1"], "the capacity is the budget again")

  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"])
  assert.equal(controller.full(), true, "t0 is no longer counted as ended")
})

test("a try made while every session is held elsewhere that ends admits nobody else", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(3))
  for (const key of ["t0", "t1", "t2"]) controller.setVisible(key, true)
  controller.report("t0", "limited")
  controller.report("t1", "limited")
  assert.deepEqual(sorted(controller.live()), [])

  controller.promote("t1")
  controller.report("t1", "requesting")
  controller.report("t1", "unauthorized")
  assert.deepEqual(sorted(controller.live()), ["t1"], "t1 shows its state; no other poster opens")

  controller.promote("t2")
  controller.report("t2", "playing")
  controller.promote("t0")
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"], "a try that plays holds one slot, which t0 takes by swap")
})

test("disabling the grid releases every tile, ended ones included, so re-enabling opens them again", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)
  controller.report("t0", "failed")

  controller.setLimit(0)
  assert.deepEqual(sorted(controller.live()), [])

  controller.setLimit(2)
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"])
  assert.equal(controller.full(), true, "t0 holds a slot again")
})

test("raising the limit without changing the live tiles reports that the budget has room", () => {
  const changes = []
  const controller = createLiveAdmission({limit: 1, graceMs: 1000, onChange: (change) => changes.push(change)})
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  assert.equal(changes.at(-1).full, true)

  controller.setLimit(2)
  assert.deepEqual(sorted(changes.at(-1).live), ["t0"])
  assert.equal(changes.at(-1).full, false)
})

test("a tile refused as limited stays a poster when a slot frees later on the page, until it is clicked", () => {
  const {controller} = admission(2)
  controller.setTiles(tiles(2))
  controller.setVisible("t0", true)
  controller.setVisible("t1", true)
  controller.report("t1", "requesting")
  controller.report("t0", "limited")
  controller.report("t1", "unauthorized")
  assert.deepEqual(sorted(controller.live()), ["t1"], "t0 is not reopened on its own")

  controller.promote("t0")
  assert.deepEqual(sorted(controller.live()), ["t0", "t1"])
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
