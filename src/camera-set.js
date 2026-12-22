import {useEffect, useMemo, useRef, useState} from "react"

import {useDashboardApi} from "./react.js"
import {DEFAULT_MAX_CAMERA_TILES} from "./camera-stream.js"

// Camera sets and the live budget. The host evaluates an `in:cameras` query or
// a saved wall on the server with the viewer's permissions and returns one page
// at a time; the SDK never asks for the whole estate. Retired cameras are never
// returned; missing ones are, with `lifecycle_state: "missing"`.

export const DEFAULT_CAMERA_PAGE_SIZE = 9

export function positiveInteger(value) {
  return Number.isInteger(value) && value > 0 ? value : null
}

function cameraSetError(code, message) {
  const error = new Error(message)
  error.name = "DashboardCameraError"
  error.code = code
  return error
}

// Builds the `api.camera.resolveSet` request. Exactly one of `query` or
// `wallId` selects the set; `panelId` picks one camera grid of a wall.
export function cameraSetRequest({query, wallId, panelId, pageSize, cursor = null} = {}) {
  const hasQuery = typeof query === "string" && query.trim() !== ""
  const hasWall = wallId != null && String(wallId) !== ""
  if (hasQuery === hasWall) {
    throw cameraSetError("invalid_request", "a camera set needs exactly one of query or wallId")
  }

  const page = {limit: positiveInteger(pageSize) ?? DEFAULT_CAMERA_PAGE_SIZE, cursor: cursor || null}
  if (hasQuery) return {query: query.trim(), page}
  return panelId != null ? {wall_id: String(wallId), panel_id: String(panelId), page} : {wall_id: String(wallId), page}
}

const EMPTY_PAGE = Object.freeze({
  cameras: [],
  loading: false,
  error: null,
  pageIndex: 0,
  hasNext: false,
  hasPrev: false,
  totalCount: null,
})

// Framework-free pager behind useCameraSet. Cursors are kept per page index so
// `prev` re-requests a page the host already issued a cursor for; a response
// that arrives after a newer request is dropped.
export function createCameraSetPager({api, query, wallId, panelId, pageSize, onChange = () => {}}) {
  const cursors = [null]
  let pageIndex = 0
  let nextCursor = null
  let sequence = 0
  let disposed = false
  let state = EMPTY_PAGE

  const update = (next) => {
    state = {...state, ...next}
    if (!disposed) onChange(state)
  }

  const load = (index) => {
    const request = sequence + 1
    sequence = request

    let body
    try {
      body = cameraSetRequest({query, wallId, panelId, pageSize, cursor: cursors[index]})
      if (typeof api?.camera?.resolveSet !== "function") {
        throw cameraSetError("capability_denied", "host has no camera.resolveSet API")
      }
    } catch (error) {
      update({loading: false, error})
      return Promise.resolve(state)
    }

    update({loading: true, error: null})
    return Promise.resolve()
      .then(() => api.camera.resolveSet(body))
      .then((result) => {
        if (disposed || request !== sequence) return state
        pageIndex = index
        nextCursor = result?.pagination?.next_cursor || null
        const total = Number(result?.total_count)
        update({
          cameras: Array.isArray(result?.cameras) ? result.cameras : [],
          loading: false,
          error: null,
          pageIndex,
          hasNext: Boolean(nextCursor),
          hasPrev: pageIndex > 0,
          totalCount: Number.isFinite(total) && total >= 0 ? total : null,
        })
        return state
      })
      .catch((error) => {
        if (disposed || request !== sequence) return state
        update({loading: false, error})
        return state
      })
  }

  return {
    get state() {
      return state
    },
    load: () => load(0),
    reload: () => load(pageIndex),
    next() {
      if (!nextCursor) return Promise.resolve(state)
      cursors[pageIndex + 1] = nextCursor
      cursors.length = pageIndex + 2
      return load(pageIndex + 1)
    },
    prev() {
      if (pageIndex === 0) return Promise.resolve(state)
      return load(pageIndex - 1)
    },
    dispose() {
      disposed = true
    },
  }
}

// One page of a camera set. Pass `{query}` or `{wallId, panelId?}`; changing
// either (or `pageSize`) starts again at the first page.
export function useCameraSet({query, wallId, panelId, pageSize, enabled = true} = {}) {
  const api = useDashboardApi()
  const [state, setState] = useState(EMPTY_PAGE)
  const pagerRef = useRef(null)
  const size = positiveInteger(pageSize) ?? DEFAULT_CAMERA_PAGE_SIZE

  useEffect(() => {
    if (!enabled) {
      setState(EMPTY_PAGE)
      return undefined
    }

    const pager = createCameraSetPager({api, query, wallId, panelId, pageSize: size, onChange: setState})
    pagerRef.current = pager
    pager.load()

    return () => {
      pager.dispose()
      if (pagerRef.current === pager) pagerRef.current = null
    }
  }, [api, query, wallId, panelId, size, enabled])

  return useMemo(
    () => ({
      ...state,
      pageSize: size,
      next: () => pagerRef.current?.next(),
      prev: () => pagerRef.current?.prev(),
      reload: () => pagerRef.current?.reload(),
    }),
    [state, size]
  )
}

export function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0 ? value : null
}

// The host's per-renderer session cap; zero is a cap.
function rendererCap(api) {
  return nonNegativeInteger(api?.camera?.maxSessions)
}

// Without an issued budget: nine live tiles, or fewer if the renderer allows fewer.
function fallbackLimit(api) {
  return Math.min(DEFAULT_MAX_CAMERA_TILES, rendererCap(api) ?? DEFAULT_MAX_CAMERA_TILES)
}

// Resolves the viewer's live budget: `{limit, source, error}`. `source` is
// "host" when `api.camera.budget()` issued it and "fallback" otherwise. The
// limit never exceeds the host's per-renderer `maxSessions`.
export function readCameraLiveBudget(api) {
  const fallback = fallbackLimit(api)
  if (typeof api?.camera?.budget !== "function") {
    return Promise.resolve({limit: fallback, source: "fallback", error: null})
  }

  return Promise.resolve()
    .then(() => api.camera.budget())
    .then((budget) => {
      const limit = nonNegativeInteger(budget?.limit)
      if (limit === null) return {limit: fallback, source: "fallback", error: null}
      const cap = rendererCap(api)
      return {limit: cap == null ? limit : Math.min(limit, cap), source: "host", error: null}
    })
    .catch((error) => ({limit: fallback, source: "fallback", error}))
}

// Live budget for React. While a host budget is loading the limit is 0, so no
// tile goes live on a guess.
export function useCameraLiveBudget() {
  const api = useDashboardApi()
  const hostBudget = typeof api?.camera?.budget === "function"
  const [budget, setBudget] = useState(() =>
    hostBudget
      ? {limit: 0, source: "host", error: null, loading: true}
      : {limit: fallbackLimit(api), source: "fallback", error: null, loading: false}
  )

  useEffect(() => {
    let cancelled = false
    readCameraLiveBudget(api).then((next) => {
      if (!cancelled) setBudget({...next, loading: false})
    })
    return () => {
      cancelled = true
    }
  }, [api])

  return budget
}
