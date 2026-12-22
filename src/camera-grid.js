import React, {useCallback, useEffect, useMemo, useRef, useState} from "react"

import {useDashboardApi} from "./react.js"
import {CAMERA_STATES, CameraTile, DEFAULT_MAX_CAMERA_TILES, cameraKey, cameraLiveEligible} from "./camera-stream.js"
import {DEFAULT_CAMERA_PAGE_SIZE, useCameraLiveBudget, useCameraSet} from "./camera-set.js"
import {DEFAULT_RELEASE_GRACE_MS, createLiveAdmission} from "./camera-admission.js"

// A paged camera grid that never holds more live sessions than the viewer's
// live budget. Cameras come from the host one page at a time (`query` or
// `wallId`) or from a list the package already has (`cameras`). Every tile on
// the page renders; only visible tiles inside the budget stream, and the rest
// show posters or placeholders until scrolled into view or promoted by a click.

export function cameraGridColumns(count) {
  if (count <= 1) return 1
  return Math.ceil(Math.sqrt(count))
}

function positiveInteger(value) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : null
}

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0 ? value : null
}

// Pages a package-supplied list locally, with the same shape as useCameraSet.
// A page size of zero shows no tiles.
function useListPages(cameras, pageSize) {
  const list = Array.isArray(cameras) ? cameras : []
  const pageCount = pageSize > 0 ? Math.max(1, Math.ceil(list.length / pageSize)) : 1
  const [requested, setRequested] = useState(0)
  const pageIndex = Math.min(requested, pageCount - 1)

  return {
    cameras: list.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize),
    loading: false,
    error: null,
    pageIndex,
    hasNext: pageIndex < pageCount - 1,
    hasPrev: pageIndex > 0,
    totalCount: list.length,
    next: () => setRequested(Math.min(pageIndex + 1, pageCount - 1)),
    prev: () => setRequested(Math.max(pageIndex - 1, 0)),
  }
}

// Wires createLiveAdmission to the page's tiles, the budget and an
// IntersectionObserver. Without IntersectionObserver every tile counts as
// visible. `tiles` must keep its identity while the page is unchanged.
// Returns the live keys, a stable ref callback per tile and promote.
function useLiveTiles(tiles, limit, graceMs) {
  const [live, setLive] = useState(() => new Set())
  const admissionRef = useRef(null)
  if (admissionRef.current === null) admissionRef.current = createLiveAdmission({limit, graceMs, onChange: setLive})
  const admission = admissionRef.current

  const observerRef = useRef(null)
  const elementsRef = useRef(new Map())
  const keysRef = useRef(new WeakMap())
  const refsRef = useRef(new Map())

  useEffect(() => {
    admission.setTiles(tiles)
    for (const key of [...refsRef.current.keys()]) {
      if (!tiles.some((tile) => tile.key === key)) refsRef.current.delete(key)
    }
  }, [admission, tiles])

  useEffect(() => admission.setLimit(limit), [admission, limit])

  useEffect(() => {
    const Observer = globalThis.IntersectionObserver
    if (typeof Observer !== "function") {
      for (const key of elementsRef.current.keys()) admission.setVisible(key, true)
      return () => admission.dispose()
    }

    const observer = new Observer((entries) => {
      for (const entry of entries) {
        const key = keysRef.current.get(entry.target)
        if (key != null) admission.setVisible(key, entry.isIntersecting)
      }
    })
    observerRef.current = observer
    for (const element of elementsRef.current.values()) observer.observe(element)

    return () => {
      observer.disconnect()
      observerRef.current = null
      admission.dispose()
    }
  }, [admission])

  const tileRef = useCallback(
    (key) => {
      if (!refsRef.current.has(key)) {
        refsRef.current.set(key, (element) => {
          const previous = elementsRef.current.get(key)
          if (previous && previous !== element) observerRef.current?.unobserve(previous)
          if (!element) {
            elementsRef.current.delete(key)
            admission.setVisible(key, false)
            return
          }
          elementsRef.current.set(key, element)
          keysRef.current.set(element, key)
          if (observerRef.current) observerRef.current.observe(element)
          else if (typeof globalThis.IntersectionObserver !== "function") admission.setVisible(key, true)
        })
      }
      return refsRef.current.get(key)
    },
    [admission]
  )

  return {live, tileRef, promote: (key, refused) => admission.promote(key, refused)}
}

const pagerStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: "0.5rem",
  padding: "0.25rem 0",
  font: "12px/1.3 system-ui, sans-serif",
}

const errorStyle = {padding: "0.25rem 0", color: "#f87171", font: "12px/1.3 system-ui, sans-serif"}

function Pager({page}) {
  if (!page.hasNext && !page.hasPrev) return null
  return React.createElement(
    "div",
    {style: pagerStyle, "data-camera-grid-pager": page.pageIndex + 1},
    React.createElement("button", {type: "button", disabled: !page.hasPrev, onClick: () => page.prev()}, "Previous"),
    React.createElement("span", null, `Page ${page.pageIndex + 1}`),
    React.createElement("button", {type: "button", disabled: !page.hasNext, onClick: () => page.next()}, "Next")
  )
}

export function CameraGrid({
  cameras,
  query,
  wallId,
  panelId,
  pageSize,
  maxTiles,
  maxLive,
  releaseGraceMs = DEFAULT_RELEASE_GRACE_MS,
  columns,
  gap = "4px",
  enabled = true,
  className,
  style,
  tileStyle,
  selectedKey,
  onSelect,
  renderOverlay,
}) {
  const api = useDashboardApi()
  const fromHost = (typeof query === "string" && query.trim() !== "") || (wallId != null && wallId !== "")
  // A `cameras` list without `pageSize` keeps the 0.5 limit: at most nine tiles.
  const listLimit = Math.min(
    nonNegativeInteger(maxTiles) ?? nonNegativeInteger(api?.camera?.maxSessions) ?? DEFAULT_MAX_CAMERA_TILES,
    DEFAULT_MAX_CAMERA_TILES
  )
  const size = positiveInteger(pageSize) ?? (fromHost ? DEFAULT_CAMERA_PAGE_SIZE : listLimit)
  const hostPage = useCameraSet({query, wallId, panelId, pageSize: size, enabled: fromHost})
  const listPage = useListPages(cameras, size)
  const page = fromHost ? hostPage : listPage

  const budget = useCameraLiveBudget()
  const cap = nonNegativeInteger(maxLive)
  const limit = enabled ? Math.min(budget.limit, cap ?? budget.limit) : 0

  // A list page is re-sliced on every render; the digest keeps `tiles` stable
  // until the page's cameras or their eligibility actually change.
  const tileDigest = JSON.stringify(page.cameras.map((camera) => [cameraKey(camera), cameraLiveEligible(camera)]))
  const tiles = useMemo(() => JSON.parse(tileDigest).map(([key, eligible]) => ({key, eligible})), [tileDigest])
  const {live, tileRef, promote} = useLiveTiles(tiles, limit, releaseGraceMs)
  const columnCount = columns || cameraGridColumns(page.cameras.length)
  // Live tiles the host refused as limited, with their streams to retry.
  const limitedRef = useRef(new Map())
  const refused = (key) => limitedRef.current.has(key)

  const standby = (camera, key) => {
    if (live.has(key) || !cameraLiveEligible(camera) || limit === 0) return null
    return live.size >= limit ? "budget" : "offscreen"
  }

  const grid = React.createElement(
    "div",
    {
      className,
      style: {
        display: "grid",
        gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
        gridAutoRows: "1fr",
        gap,
        ...style,
      },
      "data-camera-grid-count": page.cameras.length,
      "data-camera-grid-live": live.size,
      "data-camera-grid-budget": limit,
      "data-camera-grid-loading": page.loading ? "true" : undefined,
    },
    page.cameras.map((camera) => {
      const key = cameraKey(camera)
      return React.createElement(
        CameraTile,
        {
          key,
          ref: tileRef(key),
          camera,
          enabled: live.has(key),
          standby: standby(camera, key),
          style: {aspectRatio: "16 / 9", cursor: "pointer", ...tileStyle},
          selected: selectedKey != null && selectedKey === key,
          onStateChange: (state, stream) => {
            if (state === CAMERA_STATES.LIMITED) limitedRef.current.set(key, stream)
            else limitedRef.current.delete(key)
          },
          onSelect: (selected) => {
            const limited = limitedRef.current.get(key)
            promote(key, refused)
            if (limited && live.has(key)) limited.retry()
            onSelect?.(selected)
          },
        },
        renderOverlay ? (stream) => renderOverlay(camera, stream) : null
      )
    })
  )

  const error = page.error
    ? React.createElement(
        "div",
        {role: "alert", style: errorStyle, "data-camera-grid-error": page.error.code || "error"},
        page.error.message || String(page.error)
      )
    : null
  return React.createElement(React.Fragment, null, grid, error, React.createElement(Pager, {page}))
}
