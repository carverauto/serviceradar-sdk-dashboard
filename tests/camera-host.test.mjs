import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import {createRoot} from "react-dom/client"

import {
  CAMERA_RECORDINGS_VIEW_CAPABILITY,
  CAMERA_SNAPSHOT_VIEW_CAPABILITY,
  CAMERA_STREAM_VIEW_CAPABILITY,
  CameraPlayback,
  CameraPoster,
  CameraTile,
  CameraWall,
} from "../src/camera.js"
import {DashboardProvider} from "../src/react.js"
import {dashboardApi, fakeCameraApi, flush, withDom} from "./camera-fakes.mjs"

async function mount(document, api, element) {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  root.render(React.createElement(DashboardProvider, {host: {}, api}, element))
  await flush()
  return {container, root}
}

const viewState = (container, kind) => container.querySelector(`[data-camera-view="${kind}"]`).getAttribute("data-camera-view-state")

test("playback mounts the host player for the range and closes it on unmount", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi()
    const api = dashboardApi(camera, [CAMERA_RECORDINGS_VIEW_CAPABILITY])
    const {container, root} = await mount(
      document,
      api,
      React.createElement(CameraPlayback, {
        cameraSourceId: "cam-7",
        start: new Date("2026-03-01T10:00:00Z"),
        end: "2026-03-01T10:05:00Z",
      })
    )

    const [player] = camera.views
    assert.equal(player.method, "playback")
    assert.equal(player.element, container.querySelector('[data-camera-view="playback"]').firstChild)
    assert.deepEqual(player.args, ["cam-7", {start: "2026-03-01T10:00:00.000Z", end: "2026-03-01T10:05:00Z"}])

    player.emit({state: "playing"})
    await flush()
    assert.equal(viewState(container, "playback"), "playing")

    root.unmount()
    await flush()
    assert.equal(player.closed, true)
  })
})

test("without the declared capability the SDK refuses and the host loads nothing", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi()
    const api = dashboardApi(camera, [CAMERA_STREAM_VIEW_CAPABILITY])
    const {container, root} = await mount(
      document,
      api,
      React.createElement(
        "div",
        null,
        React.createElement(CameraPlayback, {cameraSourceId: "cam-7", start: "2026-03-01T10:00:00Z", end: "2026-03-01T10:05:00Z"}),
        React.createElement(CameraPoster, {cameraSourceId: "cam-7"})
      )
    )

    assert.equal(camera.views.length, 0)
    assert.equal(viewState(container, "playback"), "unavailable")
    assert.equal(viewState(container, "poster"), "unavailable")
    root.unmount()
  })
})

test("a host refusal reported after mount becomes the view state", async () => {
  for (const [reason, state] of [
    ["permission_denied", "unauthorized"],
    ["camera_retired", "removed"],
    ["live_budget_exhausted", "limited"],
    ["session_limit", "limited"],
  ]) {
    await withDom(async (document) => {
      const camera = fakeCameraApi()
      const api = dashboardApi(camera, [CAMERA_RECORDINGS_VIEW_CAPABILITY])
      const {container, root} = await mount(
        document,
        api,
        React.createElement(CameraPlayback, {cameraSourceId: "cam-7", start: "2026-03-01T10:00:00Z", end: "2026-03-01T10:05:00Z"})
      )

      camera.views[0].emit({state: "failed", reason, message: `refused: ${reason}`})
      await flush()
      assert.equal(viewState(container, "playback"), state, reason)
      assert.match(container.textContent, new RegExp(`refused: ${reason}`))
      root.unmount()
    })
  }
})

test("a wall the host refuses at once for too many live sessions shows limited", async () => {
  await withDom(async (document) => {
    const refusal = Object.assign(new Error("too many live sessions"), {code: "live_budget_exhausted"})
    const camera = {
      wall() {
        throw refusal
      },
    }
    const {container, root} = await mount(
      document,
      dashboardApi(camera, [CAMERA_STREAM_VIEW_CAPABILITY]),
      React.createElement(CameraWall, {wallId: "wall-1"})
    )

    assert.equal(viewState(container, "wall"), "limited")
    assert.match(container.textContent, /too many live sessions/)
    root.unmount()
  })
})

test("a wall is rendered by the host and closed with the package", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi()
    const {root} = await mount(
      document,
      dashboardApi(camera, [CAMERA_STREAM_VIEW_CAPABILITY]),
      React.createElement(CameraWall, {wallId: "wall-1"})
    )

    const [wall] = camera.views
    assert.deepEqual([wall.method, wall.args], ["wall", ["wall-1"]])
    root.unmount()
    await flush()
    assert.equal(wall.closed, true)
  })
})

test("a tile that is not playing shows the poster with its capture time, and drops it once live", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi()
    const api = dashboardApi(camera, [CAMERA_STREAM_VIEW_CAPABILITY, CAMERA_SNAPSHOT_VIEW_CAPABILITY])
    const tile = {camera_source_id: "cam-3", stream_profile_id: "main", label: "Gate 3"}
    const {container, root} = await mount(document, api, React.createElement(CameraTile, {camera: tile}))

    const [poster] = camera.views
    assert.deepEqual([poster.method, poster.args], ["snapshot", ["cam-3"]])
    poster.emit({state: "ready", captured_at: "2026-03-01T10:00:00Z"})
    await flush()
    assert.ok(container.querySelector('[data-captured-at="2026-03-01T10:00:00Z"]'))

    camera.handles[0].emit({state: "playing"})
    await flush()
    assert.equal(poster.closed, true)
    assert.equal(container.querySelector('[data-camera-view="poster"]'), null)
    root.unmount()
  })
})
