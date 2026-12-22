import React, {useCallback, useEffect, useMemo, useRef, useState} from "react"

import {useDashboardApi} from "./react.js"
import {CameraPoster, cameraRefusalState, useCameraSnapshotAvailable} from "./camera-host.js"

// Live camera streams for dashboards that declare the `camera.stream.view`
// capability. The host owns relay sessions, signaling and playback surfaces;
// the SDK opens one host handle per tile, attaches it to a container element
// and turns host states and errors into tile state. A tile that is not playing
// shows the camera's poster when the package may view snapshots.

export const DEFAULT_MAX_CAMERA_TILES = 9

export const CAMERA_STATES = Object.freeze({
  IDLE: "idle",
  REQUESTING: "requesting",
  CONNECTING: "connecting",
  ACTIVATING: "activating",
  PLAYING: "playing",
  SUSPENDED: "suspended",
  UNAUTHORIZED: "unauthorized",
  LIMITED: "limited",
  UNAVAILABLE: "unavailable",
  REMOVED: "removed",
  FAILED: "failed",
  CLOSED: "closed",
})

const STATE_LABELS = {
  idle: "Camera idle",
  requesting: "Opening camera...",
  connecting: "Connecting...",
  activating: "Waiting for camera relay...",
  playing: "",
  suspended: "Paused",
  unauthorized: "Not authorized to view this camera",
  limited: "Too many open cameras",
  unavailable: "Camera viewing is unavailable",
  removed: "Camera removed",
  failed: "Camera unavailable",
  closed: "Closed",
}

export function cameraStateLabel(state) {
  return STATE_LABELS[state] ?? ""
}

// The host reports a refused relay open as `failed` with the server's error
// code in `reason`; refusals that have their own tile state keep it.
function eventState(event) {
  const state = event?.state || CAMERA_STATES.REQUESTING
  if (state !== CAMERA_STATES.FAILED || !event?.reason) return state
  return cameraRefusalState(event.reason)
}

// States a host handle never recovers from; the SDK closes the handle at once
// so it no longer counts against the session cap, and keeps showing the state.
export const TERMINAL_STATES = new Set([
  CAMERA_STATES.UNAUTHORIZED,
  CAMERA_STATES.LIMITED,
  CAMERA_STATES.UNAVAILABLE,
  CAMERA_STATES.REMOVED,
  CAMERA_STATES.FAILED,
  CAMERA_STATES.CLOSED,
])

export function cameraKey(camera) {
  return `${camera?.camera_source_id || ""}:${camera?.stream_profile_id || ""}`
}

// A camera may open live only with a stream, and never while it is missing
// (the vendor stopped reporting it).
export function cameraLiveEligible(camera) {
  return Boolean(camera?.camera_source_id && camera?.stream_profile_id) && camera?.lifecycle_state !== "missing"
}

// Framework-free controller behind useCameraStream. `onChange` receives
// {state, error, relaySessionId} whenever any of them changes.
export function createCameraStreamController({api, camera, onChange = () => {}}) {
  let handle = null
  let unsubscribe = null
  let element = null
  let snapshot = {state: CAMERA_STATES.IDLE, error: null, relaySessionId: null}

  const update = (next) => {
    snapshot = {...snapshot, ...next}
    onChange(snapshot)
  }

  const release = () => {
    const current = handle
    const stop = unsubscribe
    handle = null
    unsubscribe = null
    stop?.()
    current?.close()
  }

  const open = () => {
    if (handle || !cameraLiveEligible(camera)) return

    const cameraApi = api?.camera
    if (!cameraApi || typeof cameraApi.open !== "function") {
      update({
        state: CAMERA_STATES.UNAVAILABLE,
        error: {code: "capability_denied", message: "host has no camera API"},
        relaySessionId: null,
      })
      return
    }

    try {
      handle = cameraApi.open({
        camera_source_id: camera?.camera_source_id,
        stream_profile_id: camera?.stream_profile_id,
        label: camera?.label,
      })
    } catch (error) {
      update({
        state: cameraRefusalState(error?.code),
        error: {code: error?.code || "failed", message: error?.message || String(error)},
        relaySessionId: null,
      })
      return
    }

    const current = handle
    const stop = current.onState((event) => {
      if (handle !== current) return
      const state = eventState(event)
      const next = {
        state,
        error: event?.message ? {code: event.reason || event.state, message: event.message} : null,
        relaySessionId: event?.relay_session_id ?? current.relaySessionId ?? null,
      }
      if (TERMINAL_STATES.has(state)) release()
      update(next)
    })

    if (handle !== current) {
      stop?.()
      return
    }
    unsubscribe = stop
    if (element) handle.attach(element)
  }

  return {
    get snapshot() {
      return snapshot
    },
    attach(nextElement) {
      element = nextElement || null
      if (element && handle) handle.attach(element)
    },
    open,
    close() {
      release()
      element = null
      snapshot = {state: CAMERA_STATES.CLOSED, error: null, relaySessionId: null}
      onChange(snapshot)
    },
  }
}

export function useCameraAvailable() {
  const api = useDashboardApi()
  const cameraApi = api?.camera
  return Boolean(cameraApi && (typeof cameraApi.allowed !== "function" || cameraApi.allowed()))
}

export function useCameraStream(camera, options = {}) {
  const api = useDashboardApi()
  const enabled = options.enabled !== false && cameraLiveEligible(camera)
  const key = cameraKey(camera)
  const [snapshot, setSnapshot] = useState({state: CAMERA_STATES.IDLE, error: null, relaySessionId: null})
  const elementRef = useRef(null)
  const controllerRef = useRef(null)

  useEffect(() => {
    if (!enabled) {
      setSnapshot({state: CAMERA_STATES.IDLE, error: null, relaySessionId: null})
      return undefined
    }

    const controller = createCameraStreamController({api, camera, onChange: setSnapshot})
    controllerRef.current = controller
    controller.attach(elementRef.current)
    controller.open()

    return () => {
      controller.close()
      if (controllerRef.current === controller) controllerRef.current = null
    }
    // The key identifies the camera; the camera object itself may be recreated each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key, enabled])

  const ref = useCallback((element) => {
    elementRef.current = element
    controllerRef.current?.attach(element)
  }, [])

  const close = useCallback(() => controllerRef.current?.close(), [])
  return {ref, ...snapshot, close}
}

const tileStyle = {
  position: "relative",
  overflow: "hidden",
  background: "#000",
  minHeight: 0,
}

const surfaceStyle = {position: "absolute", inset: 0}

const statusStyle = {
  position: "absolute",
  inset: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0.5rem",
  color: "#e5e5e5",
  font: "12px/1.3 system-ui, sans-serif",
  textAlign: "center",
  pointerEvents: "none",
}

const labelStyle = {
  position: "absolute",
  left: "0.5rem",
  top: "0.4rem",
  color: "#fff",
  font: "600 12px/1.2 system-ui, sans-serif",
  textShadow: "0 1px 2px rgba(0,0,0,0.8)",
  pointerEvents: "none",
}

// Why a grid tile is not live: off screen, over the live budget, or a camera
// the vendor stopped reporting (missing cameras never take a live slot).
const STANDBY_LABELS = {
  offscreen: "",
  budget: "Live budget reached - select to play live",
  missing: "Camera missing",
}

export function CameraTile({
  ref,
  camera,
  enabled = true,
  standby = null,
  className,
  style,
  onStateChange,
  selected = false,
  onSelect,
  children,
}) {
  const stream = useCameraStream(camera, {enabled})
  const posterAllowed = useCameraSnapshotAvailable()

  useEffect(() => {
    onStateChange?.(stream.state, stream)
    // Report state transitions only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream.state])

  const idle = stream.state === CAMERA_STATES.IDLE
  const reason = camera?.lifecycle_state === "missing" ? "missing" : standby
  const status = idle && reason ? STANDBY_LABELS[reason] ?? "" : cameraStateLabel(stream.state)
  const showPoster = posterAllowed && stream.state !== CAMERA_STATES.PLAYING && Boolean(camera?.camera_source_id)
  const outline = selected ? {outline: "2px solid #38bdf8", outlineOffset: "-2px"} : null

  return React.createElement(
    "div",
    {
      ref,
      className,
      style: {...tileStyle, ...outline, ...style},
      "data-camera-state": stream.state,
      "data-camera-standby": idle && reason ? reason : undefined,
      "data-camera-source-id": camera?.camera_source_id,
      onClick: onSelect ? () => onSelect(camera) : undefined,
    },
    showPoster ? React.createElement(CameraPoster, {cameraSourceId: camera.camera_source_id, showStatus: false, style: surfaceStyle}) : null,
    React.createElement("div", {ref: stream.ref, style: surfaceStyle}),
    status ? React.createElement("div", {style: statusStyle}, status) : null,
    camera?.label ? React.createElement("div", {style: labelStyle}, camera.label) : null,
    typeof children === "function" ? children(stream) : children || null
  )
}
