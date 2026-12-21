// Test doubles for the host camera API (`api.camera`) and a happy-dom window
// for camera tests that mount React. Not a test file: node --test only runs
// tests/*.test.mjs.

import {Window} from "happy-dom"

export function inventedCameras(count, {missing = []} = {}) {
  return Array.from({length: count}, (_, index) => ({
    camera_source_id: `cam-${index}`,
    stream_profile_id: "main",
    label: `Gate ${index}`,
    lifecycle_state: missing.includes(index) ? "missing" : "active",
  }))
}

// A host handle: records close() and replays `initial` to each new listener.
function stateful(extra = {}, initial = null) {
  const listeners = new Set()
  return {
    closed: false,
    emit(event) {
      for (const listener of [...listeners]) listener(event)
    },
    onState(listener) {
      listeners.add(listener)
      if (initial) listener(initial)
      return () => listeners.delete(listener)
    },
    close() {
      this.closed = true
    },
    ...extra,
  }
}

// `cameras` backs resolveSet with numeric cursors; `budget` adds budget().
export function fakeCameraApi({openError, cameras = [], budget, maxSessions = 9} = {}) {
  const handles = []
  const views = []
  const setRequests = []

  const view = (method) => (element, ...args) => {
    const handle = stateful({method, element, args})
    views.push(handle)
    return handle
  }

  const api = {
    handles,
    views,
    setRequests,
    maxSessions,
    allowed: () => !openError,
    open(request) {
      if (openError) {
        const error = new Error(openError)
        error.code = openError
        throw error
      }
      const handle = stateful(
        {
          request,
          attached: [],
          relaySessionId: "relay-1",
          attach(element) {
            this.attached.push(element)
            return this
          },
        },
        {state: "requesting"}
      )
      handles.push(handle)
      return handle
    },
    activeCount: () => handles.filter((handle) => !handle.closed).length,
    resolveSet(request) {
      setRequests.push(request)
      const offset = Number(request.page.cursor || 0)
      const next = offset + request.page.limit
      return Promise.resolve({
        cameras: cameras.slice(offset, next),
        pagination: {next_cursor: next < cameras.length ? String(next) : null},
        total_count: cameras.length,
      })
    },
    wall: view("wall"),
    playback: view("playback"),
    snapshot: view("snapshot"),
  }

  if (budget !== undefined) api.budget = () => Promise.resolve({limit: budget})
  return api
}

// The dashboard API around a fake camera API; `capabilities` lists what the
// manifest declares (omit to model an older host without capabilityAllowed).
export function dashboardApi(camera, capabilities) {
  if (!capabilities) return {camera}
  return {camera, capabilityAllowed: (capability) => capabilities.includes(capability)}
}

const nativeSetTimeout = globalThis.setTimeout

export async function flush(ticks = 4) {
  for (let index = 0; index < ticks; index += 1) {
    await new Promise((resolve) => nativeSetTimeout(resolve, 5))
  }
}

const DOM_GLOBALS = ["window", "document", "HTMLElement", "Element", "Node", "Event", "MouseEvent"]

export async function withDom(fn) {
  const win = new Window({url: "https://dashboard.example.com/"})
  const previous = new Map(DOM_GLOBALS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const key of DOM_GLOBALS) {
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value: key === "window" ? win : win[key]})
  }

  try {
    return await fn(win.document)
  } finally {
    await flush()
    await win.happyDOM.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
}
