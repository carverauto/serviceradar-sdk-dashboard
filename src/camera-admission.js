// Live admission for camera grids: which tiles may hold a live session.
//
// A tile goes live only while it is eligible (it has a stream and the camera is
// not missing), on screen, and inside the grid's capacity. Tiles are admitted
// in page order. A tile that scrolls off screen keeps its session for `graceMs`
// so a short scroll does not reconnect, unless a visible tile is waiting for
// its slot. `promote(key)` makes a visible tile live, demoting the least
// recently focused tile that holds a session when the capacity is full.
//
// The capacity starts at the grid's limit, which is unbounded unless the package
// or an older host sets one. A live tile the host refuses as
// `limited` leaves the live set, and the capacity becomes the number of tiles
// still holding a session (the other sessions are held elsewhere) until the
// page or the limit changes. A live tile that ended without a session
// (unauthorized, removed, failed...) stays live to show its state but holds no
// slot and is never demoted.

import {TERMINAL_STATES} from "./camera-stream.js"

export const DEFAULT_RELEASE_GRACE_MS = 30_000

const OPENING_STATES = new Set(["idle", "requesting"])

export function createLiveAdmission({
  limit = 0,
  graceMs = DEFAULT_RELEASE_GRACE_MS,
  onChange = () => {},
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
} = {}) {
  let order = []
  let maxLive = Math.max(0, Number(limit) || 0)
  let capacity = maxLive
  const eligible = new Set()
  const visible = new Set()
  const live = new Set()
  const ended = new Set()
  // Tiles the host refused as limited; only a click admits them again.
  const refused = new Set()
  // A tile clicked while every session is held elsewhere; it holds no slot
  // until it shows it got a session.
  let trying = null
  const focusedAt = new Map()
  const graceTimers = new Map()
  let clock = 0

  const focus = (key) => focusedAt.set(key, (clock += 1))

  const cancelGrace = (key) => {
    if (!graceTimers.has(key)) return
    clearTimer(graceTimers.get(key))
    graceTimers.delete(key)
  }

  // A live tile that left the screen keeps its slot until its grace timer fires.
  const holdsSlot = (key) => eligible.has(key) && (visible.has(key) || graceTimers.has(key))
  const holding = () => [...live].filter((key) => !ended.has(key) && key !== trying).length
  const full = () => holding() >= capacity

  const leastRecentlyFocused = (candidate = () => true) => {
    let victim = null
    for (const key of live) {
      if (ended.has(key) || key === trying || !candidate(key)) continue
      if (victim === null || (focusedAt.get(key) ?? 0) < (focusedAt.get(victim) ?? 0)) victim = key
    }
    return victim
  }

  const demote = (key) => {
    live.delete(key)
    ended.delete(key)
    if (key === trying) trying = null
    cancelGrace(key)
  }

  const signature = () => JSON.stringify([[...live].sort(), full(), [...refused].sort()])
  const emit = () => onChange({live: new Set(live), full: full(), refused: new Set(refused)})

  const admissible = (key) => !live.has(key) && !refused.has(key) && eligible.has(key) && visible.has(key)

  const recompute = (before = signature()) => {
    for (const key of [...live]) {
      if (!holdsSlot(key)) demote(key)
    }
    while (holding() > capacity) demote(leastRecentlyFocused())
    const waiting = order.filter(admissible).length
    for (let free = capacity - holding(); free < waiting; free += 1) {
      const offscreen = leastRecentlyFocused((key) => !visible.has(key))
      if (offscreen === null) break
      demote(offscreen)
    }
    for (const key of order) {
      if (full()) break
      if (admissible(key)) {
        live.add(key)
        focus(key)
      }
    }

    if (signature() !== before) emit()
  }

  return {
    live: () => new Set(live),
    full,
    // `tiles` is the page in display order: [{key, eligible}].
    setTiles(tiles) {
      const before = signature()
      order = tiles.map((tile) => tile.key)
      const present = new Set(order)
      eligible.clear()
      for (const tile of tiles) if (tile.eligible) eligible.add(tile.key)
      for (const key of [...visible]) if (!present.has(key)) visible.delete(key)
      for (const key of [...graceTimers.keys()]) if (!present.has(key)) cancelGrace(key)
      for (const key of [...focusedAt.keys()]) if (!present.has(key)) focusedAt.delete(key)
      for (const key of [...ended]) if (!present.has(key)) ended.delete(key)
      capacity = maxLive
      trying = null
      refused.clear()
      recompute(before)
    },
    setLimit(next) {
      const before = signature()
      maxLive = Math.max(0, Number(next) || 0)
      capacity = maxLive
      trying = null
      refused.clear()
      if (maxLive === 0) for (const key of [...live]) demote(key)
      recompute(before)
    },
    setVisible(key, isVisible) {
      if (isVisible) {
        cancelGrace(key)
        visible.add(key)
      } else {
        if (!visible.delete(key)) return
        if (live.has(key) && !graceTimers.has(key)) {
          graceTimers.set(
            key,
            setTimer(() => {
              graceTimers.delete(key)
              recompute()
            }, graceMs)
          )
        }
      }
      recompute()
    },
    // The stream state of a tile; only live tiles count.
    report(key, state) {
      if (!live.has(key)) return
      const before = signature()
      if (state === "limited") {
        demote(key)
        refused.add(key)
        capacity = holding()
      } else if (TERMINAL_STATES.has(state)) {
        ended.add(key)
        if (key === trying) trying = null
      } else {
        ended.delete(key)
        if (key === trying && !OPENING_STATES.has(state)) {
          trying = null
          capacity = Math.max(capacity, holding())
        }
      }
      recompute(before)
    },
    promote(key) {
      if (live.has(key)) {
        focus(key)
        return
      }
      if (!eligible.has(key) || !visible.has(key) || maxLive === 0) return
      refused.delete(key)
      if (full()) {
        const victim = leastRecentlyFocused()
        if (victim !== null) demote(victim)
        else {
          if (trying !== null) demote(trying)
          trying = key
        }
      }
      live.add(key)
      focus(key)
      emit()
    },
    dispose() {
      for (const key of [...graceTimers.keys()]) cancelGrace(key)
    },
  }
}
