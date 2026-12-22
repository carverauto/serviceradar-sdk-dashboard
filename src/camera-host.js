import React, {useCallback, useEffect, useRef, useState} from "react"

import {useDashboardApi} from "./react.js"
import {DashboardCapabilityError} from "./live.js"

// Camera views the host renders into an element the package supplies: saved
// camera walls, recording playback and snapshot posters. The host owns the
// player, the media requests and their authorization; the SDK mounts one host
// handle per element, follows its states and closes it on unmount.

export const CAMERA_STREAM_VIEW_CAPABILITY = "camera.stream.view"
export const CAMERA_RECORDINGS_VIEW_CAPABILITY = "camera.recordings.view"
export const CAMERA_SNAPSHOT_VIEW_CAPABILITY = "camera.snapshot.view"

export const CAMERA_VIEW_STATES = Object.freeze({
  IDLE: "idle",
  LOADING: "loading",
  READY: "ready",
  PLAYING: "playing",
  PAUSED: "paused",
  UNAUTHORIZED: "unauthorized",
  LIMITED: "limited",
  UNAVAILABLE: "unavailable",
  REMOVED: "removed",
  FAILED: "failed",
  CLOSED: "closed",
})

const VIEW_LABELS = {
  idle: "",
  loading: "Loading...",
  ready: "",
  playing: "",
  paused: "",
  unauthorized: "Not authorized",
  limited: "Too many open cameras",
  unavailable: "Not available",
  removed: "Camera removed",
  failed: "Could not load",
  closed: "",
}

export function cameraViewStateLabel(state) {
  return VIEW_LABELS[state] ?? ""
}

// A host without `capabilityAllowed` gates the API itself (older hosts); a host
// that has it and says no is final, and the SDK never calls the method.
function capabilityDeclared(api, capability) {
  return typeof api?.capabilityAllowed !== "function" || api.capabilityAllowed(capability) === true
}

export function cameraViewAvailable(api, method, capability) {
  return capabilityDeclared(api, capability) && typeof api?.camera?.[method] === "function"
}

// The state a host refusal code shows as, for live tiles and host views alike.
export function cameraRefusalState(code) {
  switch (code) {
    case "capability_denied":
      return "unavailable"
    case "permission_denied":
      return "unauthorized"
    case "session_limit":
    case "live_budget_exhausted":
      return "limited"
    case "camera_retired":
      return "removed"
    default:
      return "failed"
  }
}

const IDLE_SNAPSHOT = Object.freeze({state: CAMERA_VIEW_STATES.IDLE, error: null, detail: null})

// Framework-free controller behind the host view hooks. `mount(element)`
// calls `api.camera[method](element, ...args)` once; `onChange` receives
// {state, error, detail} where detail is the host's latest state event.
export function createCameraViewController({api, method, capability, args = [], onChange = () => {}}) {
  let handle = null
  let unsubscribe = null
  let snapshot = IDLE_SNAPSHOT

  const update = (next) => {
    snapshot = {...snapshot, ...next}
    onChange(snapshot)
  }

  const refuse = (error) => {
    const code = error?.code || "failed"
    update({state: cameraRefusalState(code), error: {code, message: error?.message || String(error)}})
  }

  return {
    get snapshot() {
      return snapshot
    },
    mount(element) {
      if (handle || !element) return
      if (!capabilityDeclared(api, capability)) return refuse(new DashboardCapabilityError(capability))
      if (typeof api?.camera?.[method] !== "function") {
        return refuse(new DashboardCapabilityError(capability, `host has no camera.${method} API`))
      }

      update({state: CAMERA_VIEW_STATES.LOADING, error: null})
      try {
        handle = api.camera[method](element, ...args) || null
      } catch (error) {
        return refuse(error)
      }

      unsubscribe = handle?.onState?.((event) => {
        const state = event?.state || CAMERA_VIEW_STATES.LOADING
        const failed = state === CAMERA_VIEW_STATES.FAILED || state === CAMERA_VIEW_STATES.UNAUTHORIZED
        update({
          state: state === CAMERA_VIEW_STATES.FAILED && event?.reason ? cameraRefusalState(event.reason) : state,
          error: failed || event?.message ? {code: event?.reason || state, message: event?.message || ""} : null,
          detail: event || null,
        })
      }) || null
    },
    close() {
      unsubscribe?.()
      unsubscribe = null
      handle?.close?.()
      handle = null
      snapshot = {state: CAMERA_VIEW_STATES.CLOSED, error: null, detail: null}
      onChange(snapshot)
    },
  }
}

// Mounts a host view into the element the returned `ref` is attached to.
// `key` identifies the request; a new key closes the old view and mounts anew.
function useCameraView({method, capability, args, key, enabled}) {
  const api = useDashboardApi()
  const [element, setElement] = useState(null)
  const [snapshot, setSnapshot] = useState(IDLE_SNAPSHOT)
  const controllerRef = useRef(null)
  const argsRef = useRef(args)
  argsRef.current = args

  useEffect(() => {
    if (!enabled || !element) {
      setSnapshot(IDLE_SNAPSHOT)
      return undefined
    }

    const controller = createCameraViewController({api, method, capability, args: argsRef.current, onChange: setSnapshot})
    controllerRef.current = controller
    controller.mount(element)

    return () => {
      controller.close()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [api, method, capability, key, enabled, element])

  const close = useCallback(() => controllerRef.current?.close(), [])
  return {ref: setElement, ...snapshot, close}
}

export function useCameraSnapshotAvailable() {
  return cameraViewAvailable(useDashboardApi(), "snapshot", CAMERA_SNAPSHOT_VIEW_CAPABILITY)
}

export function useCameraPlaybackAvailable() {
  return cameraViewAvailable(useDashboardApi(), "playback", CAMERA_RECORDINGS_VIEW_CAPABILITY)
}

export function useCameraPoster(cameraSourceId, options = {}) {
  const id = cameraSourceId ? String(cameraSourceId) : ""
  return useCameraView({
    method: "snapshot",
    capability: CAMERA_SNAPSHOT_VIEW_CAPABILITY,
    args: [id],
    key: id,
    enabled: options.enabled !== false && Boolean(id),
  })
}

// `range` is {start, end} as ISO-8601 strings or Date objects.
export function cameraPlaybackRange(range) {
  const iso = (value) => (value instanceof Date ? value.toISOString() : value ? String(value) : null)
  return {start: iso(range?.start), end: iso(range?.end)}
}

export function useCameraPlayback(cameraSourceId, range, options = {}) {
  const id = cameraSourceId ? String(cameraSourceId) : ""
  const span = cameraPlaybackRange(range)
  return useCameraView({
    method: "playback",
    capability: CAMERA_RECORDINGS_VIEW_CAPABILITY,
    args: [id, span],
    key: `${id}|${span.start}|${span.end}`,
    enabled: options.enabled !== false && Boolean(id && span.start && span.end),
  })
}

export function useCameraWall(wallId, options = {}) {
  const id = wallId ? String(wallId) : ""
  return useCameraView({
    method: "wall",
    capability: CAMERA_STREAM_VIEW_CAPABILITY,
    args: [id],
    key: id,
    enabled: options.enabled !== false && Boolean(id),
  })
}

const fillStyle = {position: "absolute", inset: 0}

const statusStyle = {
  ...fillStyle,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "#e5e5e5",
  font: "12px/1.3 system-ui, sans-serif",
  textAlign: "center",
  pointerEvents: "none",
}

const captureStyle = {
  position: "absolute",
  right: "0.5rem",
  bottom: "0.4rem",
  color: "#fff",
  font: "11px/1.2 system-ui, sans-serif",
  textShadow: "0 1px 2px rgba(0,0,0,0.8)",
  pointerEvents: "none",
}

function captureTimeLabel(capturedAt) {
  const time = capturedAt ? new Date(capturedAt) : null
  return time && !Number.isNaN(time.getTime()) ? time.toLocaleTimeString() : ""
}

function hostView(view, {kind, id, className, style, children, extra, showStatus = true}) {
  const status = showStatus ? cameraViewStateLabel(view.state) : ""
  return React.createElement(
    "div",
    {
      className,
      style: {position: "relative", overflow: "hidden", minHeight: 0, ...style},
      "data-camera-view": kind,
      "data-camera-view-state": view.state,
      "data-camera-view-id": id || undefined,
    },
    React.createElement("div", {ref: view.ref, style: fillStyle}),
    status ? React.createElement("div", {style: statusStyle}, view.error?.message || status) : null,
    extra || null,
    typeof children === "function" ? children(view) : children || null
  )
}

// A camera's still image. The host draws it from the newest relay keyframe,
// recording thumbnail or edge snapshot; the SDK labels its capture time.
// `showStatus={false}` hides the loading/failure text, as inside a CameraTile
// that already shows its own.
export function CameraPoster({cameraSourceId, enabled = true, showStatus = true, className, style, children}) {
  const view = useCameraPoster(cameraSourceId, {enabled})
  const capturedAt = view.detail?.captured_at || null
  const label = captureTimeLabel(capturedAt)
  const extra = label
    ? React.createElement("div", {style: captureStyle, "data-captured-at": capturedAt}, label)
    : null
  return hostView(view, {kind: "poster", id: cameraSourceId, className, style, children, extra, showStatus})
}

// The host timeline player for one camera over a time range.
export function CameraPlayback({cameraSourceId, start, end, enabled = true, className, style, children}) {
  const view = useCameraPlayback(cameraSourceId, {start, end}, {enabled})
  return hostView(view, {kind: "playback", id: cameraSourceId, className, style, children})
}

// A saved camera wall rendered by the host with its own grid, paging, tours,
// live budget and posters. Unmounting closes every session the wall opened.
export function CameraWall({wallId, enabled = true, className, style, children}) {
  const view = useCameraWall(wallId, {enabled})
  return hostView(view, {kind: "wall", id: wallId, className, style: {minHeight: "12rem", ...style}, children})
}
