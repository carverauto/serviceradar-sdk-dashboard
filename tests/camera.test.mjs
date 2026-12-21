import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import {renderToStaticMarkup} from "react-dom/server"

import {CAMERA_STATES, CameraTile, createCameraStreamController, useCameraAvailable} from "../src/camera.js"
import {DashboardProvider} from "../src/react.js"
import {fakeCameraApi} from "./camera-fakes.mjs"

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

test("controller reports an unavailable host without a camera API", () => {
  const controller = createCameraStreamController({api: {}, camera})
  controller.open()

  assert.equal(controller.snapshot.state, CAMERA_STATES.UNAVAILABLE)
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
