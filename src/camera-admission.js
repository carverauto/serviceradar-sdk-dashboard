// Live admission for camera grids: which tiles may hold a live session.
//
// A tile goes live only while it is eligible (it has a stream and the camera is
// not missing), on screen, and inside the live budget. Tiles are admitted in
// page order. A tile that scrolls off screen keeps its session for `graceMs`
// so a short scroll does not reconnect, unless a visible tile is waiting for
// its slot. `promote(key)` makes a visible tile live, demoting the least
// recently focused live tile when the budget is full.

export const DEFAULT_RELEASE_GRACE_MS = 30_000

export function createLiveAdmission({
  limit = 0,
  graceMs = DEFAULT_RELEASE_GRACE_MS,
  onChange = () => {},
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
} = {}) {
  let order = []
  let budget = Math.max(0, Number(limit) || 0)
  const eligible = new Set()
  const visible = new Set()
  const live = new Set()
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

  const leastRecentlyFocused = (candidate = () => true) => {
    let victim = null
    for (const key of live) {
      if (!candidate(key)) continue
      if (victim === null || (focusedAt.get(key) ?? 0) < (focusedAt.get(victim) ?? 0)) victim = key
    }
    return victim
  }

  const demote = (key) => {
    live.delete(key)
    cancelGrace(key)
  }

  const recompute = () => {
    const before = [...live].sort().join("\n")

    for (const key of [...live]) {
      if (!holdsSlot(key)) live.delete(key)
    }
    while (live.size > budget) demote(leastRecentlyFocused())
    const waiting = order.filter((key) => !live.has(key) && eligible.has(key) && visible.has(key)).length
    for (let free = budget - live.size; free < waiting; free += 1) {
      const offscreen = leastRecentlyFocused((key) => !visible.has(key))
      if (offscreen === null) break
      demote(offscreen)
    }
    for (const key of order) {
      if (live.size >= budget) break
      if (!live.has(key) && eligible.has(key) && visible.has(key)) {
        live.add(key)
        focus(key)
      }
    }

    if ([...live].sort().join("\n") !== before) onChange(new Set(live))
  }

  return {
    live: () => new Set(live),
    // `tiles` is the page in display order: [{key, eligible}].
    setTiles(tiles) {
      order = tiles.map((tile) => tile.key)
      const present = new Set(order)
      eligible.clear()
      for (const tile of tiles) if (tile.eligible) eligible.add(tile.key)
      for (const key of [...visible]) if (!present.has(key)) visible.delete(key)
      for (const key of [...graceTimers.keys()]) if (!present.has(key)) cancelGrace(key)
      for (const key of [...focusedAt.keys()]) if (!present.has(key)) focusedAt.delete(key)
      recompute()
    },
    setLimit(next) {
      budget = Math.max(0, Number(next) || 0)
      recompute()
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
    // `refused(key)` tells which live tiles the host refused as limited: they
    // hold no session, so promoting one demotes a tile that really plays.
    promote(key, refused = () => false) {
      if (live.has(key) && !refused(key)) {
        focus(key)
        return
      }
      if (!eligible.has(key) || !visible.has(key) || budget === 0) return
      const playing = leastRecentlyFocused((other) => other !== key && !refused(other))
      if (live.has(key)) {
        if (playing !== null) demote(playing)
      } else if (live.size >= budget) {
        demote(playing ?? leastRecentlyFocused())
      }
      live.add(key)
      focus(key)
      onChange(new Set(live))
    },
    dispose() {
      for (const key of [...graceTimers.keys()]) cancelGrace(key)
    },
  }
}
