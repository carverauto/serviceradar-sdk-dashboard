import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import {createRoot} from "react-dom/client"
import {renderToStaticMarkup} from "react-dom/server"

import {
  CAMERA_STATES,
  CameraGrid,
  CameraTile,
  cameraGridColumns,
  cameraKey,
  createCameraStreamController,
  useCameraAvailable,
} from "../src/camera.js"
import {DashboardProvider} from "../src/react.js"
import {fakeCameraApi, flush, withDom} from "./camera-fakes.mjs"

const camera = {camera_source_id: "cam-1", stream_profile_id: "main", label: "Gate 4"}

test("controller opens a host handle, attaches it and follows host states", () => {
  const cameraApi = fakeCameraApi()
  const snapshots = []
  const controller = createCameraStreamController({
    api: {camera: cameraApi},
    camera,
    onChange: (snapshot) => snapshots.push(snapshot),
  })

  const element = {id: "tile"}
  controller.attach(element)
  controller.open()

  const [handle] = cameraApi.handles
  assert.deepEqual(handle.request, {camera_source_id: "cam-1", stream_profile_id: "main", label: "Gate 4"})
  assert.deepEqual(handle.attached, [element])

  handle.emit({state: "playing", relay_session_id: "relay-1"})
  assert.equal(controller.snapshot.state, CAMERA_STATES.PLAYING)
  assert.equal(controller.snapshot.relaySessionId, "relay-1")
  assert.deepEqual(snapshots.map((snapshot) => snapshot.state), ["requesting", "playing"])

  controller.close()
  assert.equal(handle.closed, true)
  assert.equal(controller.snapshot.state, CAMERA_STATES.CLOSED)
  assert.equal(snapshots.at(-1).state, CAMERA_STATES.CLOSED)
  assert.deepEqual(snapshots.map((snapshot) => snapshot.state), ["requesting", "playing", "closed"])
})

test("controller attaches a late element to an open handle", () => {
  const cameraApi = fakeCameraApi()
  const controller = createCameraStreamController({api: {camera: cameraApi}, camera})

  controller.open()
  controller.attach({id: "late"})

  assert.deepEqual(cameraApi.handles[0].attached, [{id: "late"}])
})

test("controller maps host errors to tile states", () => {
  for (const [code, state] of [
    ["permission_denied", CAMERA_STATES.UNAUTHORIZED],
    ["session_limit", CAMERA_STATES.LIMITED],
    ["live_budget_exhausted", CAMERA_STATES.LIMITED],
    ["capability_denied", CAMERA_STATES.UNAVAILABLE],
    ["something_else", CAMERA_STATES.FAILED],
  ]) {
    const controller = createCameraStreamController({api: {camera: fakeCameraApi({openError: code})}, camera})
    controller.open()
    assert.equal(controller.snapshot.state, state, code)
    assert.equal(controller.snapshot.error.code, code)
  }
})

test("controller maps refusals the host reports after open to tile states", () => {
  for (const [reason, state] of [
    ["live_budget_exhausted", CAMERA_STATES.LIMITED],
    ["camera_retired", CAMERA_STATES.REMOVED],
    ["relay_session_unavailable", CAMERA_STATES.FAILED],
  ]) {
    const cameraApi = fakeCameraApi()
    const controller = createCameraStreamController({api: {camera: cameraApi}, camera})
    controller.open()
    cameraApi.handles[0].emit({state: "failed", reason, message: "refused"})
    assert.equal(controller.snapshot.state, state, reason)
    assert.equal(controller.snapshot.error.code, reason)
  }
})

test("controller closes a handle the host fails while subscribing, and keeps the failure", () => {
  const handle = {
    closed: false,
    unsubscribed: false,
    attach() {},
    onState(listener) {
      listener({state: "unauthorized", message: "not allowed"})
      return () => {
        this.unsubscribed = true
      }
    },
    close() {
      this.closed = true
    },
  }
  const controller = createCameraStreamController({api: {camera: {open: () => handle}}, camera})
  controller.open()

  assert.equal(handle.closed, true)
  assert.equal(handle.unsubscribed, true)
  assert.equal(controller.snapshot.state, CAMERA_STATES.UNAUTHORIZED)
  assert.equal(controller.snapshot.error.message, "not allowed")
})

test("a reopened controller that the host refuses does not keep the earlier relay session", () => {
  const cameraApi = fakeCameraApi()
  const controller = createCameraStreamController({api: {camera: cameraApi}, camera})
  controller.open()
  cameraApi.handles[0].emit({state: "playing", relay_session_id: "relay-1"})
  cameraApi.handles[0].emit({state: "failed", reason: "relay_session_unavailable", message: "gone"})
  assert.equal(cameraApi.handles[0].closed, true)

  cameraApi.open = () => {
    throw Object.assign(new Error("too many sessions"), {code: "session_limit"})
  }
  controller.open()
  assert.equal(controller.snapshot.state, CAMERA_STATES.LIMITED)
  assert.equal(controller.snapshot.relaySessionId, null)
})

test("controller reports an unavailable host without a camera API", () => {
  const controller = createCameraStreamController({api: {}, camera})
  controller.open()

  assert.equal(controller.snapshot.state, CAMERA_STATES.UNAVAILABLE)
})

test("a missing camera never opens live, directly or when an open camera turns missing", async () => {
  const cameraApi = fakeCameraApi()
  createCameraStreamController({api: {camera: cameraApi}, camera: {...camera, lifecycle_state: "missing"}}).open()
  assert.equal(cameraApi.handles.length, 0)

  await withDom(async (document) => {
    const container = document.createElement("div")
    const root = createRoot(container)
    const render = (entry) =>
      root.render(React.createElement(DashboardProvider, {host: {}, api: {camera: cameraApi}}, React.createElement(CameraTile, {camera: entry})))

    render({...camera, lifecycle_state: "active"})
    await flush()
    assert.equal(cameraApi.handles.length, 1)

    render({...camera, lifecycle_state: "missing"})
    await flush()
    assert.equal(cameraApi.handles[0].closed, true)
    assert.equal(cameraApi.handles.length, 1)
    assert.match(container.textContent, /Camera missing/)
    root.unmount()
  })
})

test("grid lays out a near-square grid capped at nine tiles", () => {
  assert.equal(cameraGridColumns(1), 1)
  assert.equal(cameraGridColumns(4), 2)
  assert.equal(cameraGridColumns(5), 3)
  assert.equal(cameraGridColumns(9), 3)

  const cameras = Array.from({length: 12}, (_, index) => ({camera_source_id: `cam-${index}`, stream_profile_id: "main"}))
  const render = (props) =>
    renderToStaticMarkup(
      React.createElement(DashboardProvider, {host: {}, api: {camera: fakeCameraApi()}}, React.createElement(CameraGrid, {cameras, ...props}))
    )

  const markup = render({maxTiles: 20, selectedKey: cameraKey(cameras[1])})
  assert.match(markup, /data-camera-grid-count="9"/)
  assert.equal((markup.match(/data-camera-source-id=/g) || []).length, 9)
  assert.match(markup, /repeat\(3, minmax\(0, 1fr\)\)/)
  assert.match(markup, /outline:2px solid/)

  const none = render({maxTiles: 0})
  assert.match(none, /data-camera-grid-count="0"/)
  assert.doesNotMatch(none, /data-camera-grid-pager/)
})

test("tile renders its label and status before the stream plays", () => {
  const markup = renderToStaticMarkup(
    React.createElement(
      DashboardProvider,
      {host: {}, api: {camera: fakeCameraApi()}},
      React.createElement(CameraTile, {camera}, (stream) => React.createElement("span", null, `hud:${stream.state}`))
    )
  )

  assert.match(markup, /data-camera-state="idle"/)
  assert.match(markup, /Gate 4/)
  assert.match(markup, /Camera idle/)
  assert.match(markup, /hud:idle/)
})

test("useCameraAvailable follows the host's allowed() answer", () => {
  function Probe() {
    return React.createElement("span", null, String(useCameraAvailable()))
  }

  const render = (api) => renderToStaticMarkup(React.createElement(DashboardProvider, {host: {}, api}, React.createElement(Probe)))

  assert.equal(render({camera: fakeCameraApi()}), "<span>true</span>")
  assert.equal(render({camera: fakeCameraApi({openError: "permission_denied"})}), "<span>false</span>")
  assert.equal(render({}), "<span>false</span>")
})
