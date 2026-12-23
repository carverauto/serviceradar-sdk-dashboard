import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import {createRoot} from "react-dom/client"

import {CAMERA_SNAPSHOT_VIEW_CAPABILITY, CAMERA_STREAM_VIEW_CAPABILITY, CameraGrid} from "../src/camera.js"
import {DashboardProvider} from "../src/react.js"
import {dashboardApi, fakeCameraApi, flush, inventedCameras, withDom} from "./camera-fakes.mjs"

const CAPABILITIES = [CAMERA_STREAM_VIEW_CAPABILITY, CAMERA_SNAPSHOT_VIEW_CAPABILITY]

async function mount(document, api, props) {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  root.render(React.createElement(DashboardProvider, {host: {}, api}, React.createElement(CameraGrid, props)))
  await flush()
  return {container, root}
}

const open = (camera) => camera.handles.filter((handle) => !handle.closed)
const openIds = (camera) => open(camera).map((handle) => handle.request.camera_source_id)
const posters = (camera) => camera.views.filter((view) => view.method === "snapshot" && !view.closed)

test("a 36-camera page on an older host with a cap of 16 streams 16 tiles and shows posters for the rest", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({cameras: inventedCameras(36), maxSessions: 16})
    const {container, root} = await mount(document, dashboardApi(camera, CAPABILITIES), {
      query: "in:cameras group:T1",
      pageSize: 36,
    })

    assert.equal(container.querySelectorAll("[data-camera-source-id]").length, 36)
    assert.equal(open(camera).length, 16)
    for (const handle of camera.handles) handle.emit({state: "playing"})
    await flush()

    const posterIds = posters(camera).map((view) => view.args[0])
    assert.equal(posterIds.length, 20)
    assert.ok(posterIds.every((id) => !openIds(camera).includes(id)), "live tiles do not hold posters")
    assert.equal(container.querySelectorAll('[data-camera-standby="waiting"]').length, 20)

    container.querySelector('[data-camera-source-id="cam-30"]').click()
    await flush()
    assert.equal(open(camera).length, 16, "promotion demotes a live tile")
    assert.ok(openIds(camera).includes("cam-30"))

    root.unmount()
    await flush()
    assert.equal(open(camera).length, 0)
    assert.equal(posters(camera).length, 0)
  })
})

test("every tile on screen streams, however many there are", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi()
    const {root} = await mount(document, {camera}, {cameras: inventedCameras(100), pageSize: 100})

    assert.equal(open(camera).length, 100)
    root.unmount()
  })
})

test("a host that reports no session cap at all does not limit the grid, and maxLive still does", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({maxSessions: undefined})
    delete camera.maxSessions
    const all = await mount(document, {camera}, {cameras: inventedCameras(20), pageSize: 20})
    assert.equal(open(camera).length, 20)
    all.root.unmount()
    await flush()

    const some = await mount(document, {camera}, {cameras: inventedCameras(20), pageSize: 20, maxLive: 4})
    assert.equal(open(camera).length, 4)
    some.root.unmount()
  })
})

test("with one of two sessions held elsewhere, clicking posters swaps with the playing tile, one open at a time", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({maxSessions: 2})
    const {container, root} = await mount(document, {camera}, {cameras: inventedCameras(2)})
    const tile = (id) => container.querySelector(`[data-camera-source-id="${id}"]`)
    const [first, refused] = camera.handles
    first.emit({state: "playing"})
    refused.emit({state: "failed", reason: "session_limit", message: "too many sessions"})
    await flush()
    assert.deepEqual(openIds(camera), ["cam-0"])
    assert.equal(tile("cam-1").getAttribute("data-camera-standby"), "waiting")

    for (const id of ["cam-1", "cam-0", "cam-1"]) {
      tile(id).click()
      await flush()
      assert.deepEqual(openIds(camera), [id])
      camera.handles.at(-1).emit({state: "playing"})
      await flush()
    }
    root.unmount()
  })
})

test("a camera listed twice is admitted per tile and never opens past the cap", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({maxSessions: 1})
    const [entry] = inventedCameras(1)
    const {container, root} = await mount(document, {camera}, {cameras: [entry, entry]})

    assert.equal(container.querySelectorAll('[data-camera-source-id="cam-0"]').length, 2)
    assert.equal(open(camera).length, 1)
    root.unmount()
  })
})

test("camera keys that only look alike after a repeat never share a live slot", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({maxSessions: 2})
    const entry = (profile) => ({camera_source_id: "cam-1", stream_profile_id: profile, label: "Gate 1"})
    const {container, root} = await mount(document, {camera}, {cameras: [entry("main"), entry("main"), entry("main#1")]})

    assert.equal(container.querySelectorAll('[data-camera-source-id="cam-1"]').length, 3)
    assert.deepEqual(
      open(camera).map((handle) => handle.request.stream_profile_id),
      ["main", "main"],
      "the two main tiles take both sessions; main#1 waits"
    )
    root.unmount()
  })
})

test("a stream that fails releases its host session at once, keeps showing the failure and frees its slot", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({maxSessions: 1})
    const {container, root} = await mount(document, {camera}, {cameras: inventedCameras(2)})
    assert.deepEqual(openIds(camera), ["cam-0"])

    camera.handles[0].emit({state: "failed", reason: "permission_denied", message: "not allowed"})
    await flush()
    assert.equal(camera.handles[0].closed, true)
    assert.equal(container.querySelector('[data-camera-source-id="cam-0"]').getAttribute("data-camera-state"), "unauthorized")
    assert.deepEqual(openIds(camera), ["cam-1"])
    assert.equal(camera.activeCount(), 1)
    root.unmount()
  })
})

test("the same cameras on the next page start with every session free", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({maxSessions: 1})
    const [entry] = inventedCameras(1)
    const {container, root} = await mount(document, {camera}, {cameras: [entry, entry], pageSize: 1})
    camera.handles[0].emit({state: "failed", reason: "session_limit", message: "too many sessions"})
    await flush()
    assert.deepEqual(openIds(camera), [])

    ;[...container.querySelectorAll("button")].find((button) => button.textContent === "Next").click()
    await flush()
    assert.deepEqual(openIds(camera), ["cam-0"])
    root.unmount()
  })
})

test("a tile refused as limited keeps its select-to-play label after a slot frees", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({maxSessions: 2})
    const {container, root} = await mount(document, {camera}, {cameras: inventedCameras(2)})
    const [refused, unauthorized] = camera.handles
    refused.emit({state: "failed", reason: "session_limit", message: "too many sessions"})
    await flush()
    unauthorized.emit({state: "failed", reason: "permission_denied", message: "not allowed"})
    await flush()

    const tile = container.querySelector('[data-camera-source-id="cam-0"]')
    assert.equal(tile.getAttribute("data-camera-standby"), "waiting")
    assert.match(tile.textContent, /Select to play live/)
    root.unmount()
  })
})

test("the grid shows the host's error for a failed first page, and keeps the page when Next fails", async () => {
  await withDom(async (document) => {
    const refusal = Object.assign(new Error("camera sets are not available"), {code: "capability_denied"})
    const {container: first, root: firstRoot} = await mount(document, {camera: {open() {}}}, {query: "in:cameras"})
    assert.match(first.querySelector('[role="alert"]').textContent, /no camera.resolveSet/)
    firstRoot.unmount()

    const camera = fakeCameraApi({cameras: inventedCameras(12), maxSessions: 0})
    const resolve = camera.resolveSet
    camera.resolveSet = (request) => (request.page.cursor ? Promise.reject(refusal) : resolve(request))
    const {container, root} = await mount(document, {camera}, {query: "in:cameras", pageSize: 9})
    assert.equal(container.querySelector('[role="alert"]'), null)

    ;[...container.querySelectorAll("button")].find((button) => button.textContent === "Next").click()
    await flush()
    assert.equal(container.querySelector('[role="alert"]').textContent, "camera sets are not available")
    assert.equal(container.querySelectorAll("[data-camera-source-id]").length, 9)
    assert.ok(container.querySelector('[data-camera-source-id="cam-0"]'))
    root.unmount()
  })
})

test("paging fetches the next page from the host and moves the live sessions with it", async () => {
  await withDom(async (document) => {
    const camera = fakeCameraApi({cameras: inventedCameras(20, {missing: [10]}), maxSessions: 16})
    const {container, root} = await mount(document, dashboardApi(camera, CAPABILITIES), {wallId: "wall-1", pageSize: 9})

    assert.deepEqual(openIds(camera), inventedCameras(9).map((entry) => entry.camera_source_id))
    const next = [...container.querySelectorAll("button")].find((button) => button.textContent === "Next")
    next.click()
    await flush()

    assert.deepEqual(
      camera.setRequests.map((request) => [request.wall_id, request.page.cursor]),
      [
        ["wall-1", null],
        ["wall-1", "9"],
      ]
    )
    assert.deepEqual(openIds(camera), ["cam-9", "cam-11", "cam-12", "cam-13", "cam-14", "cam-15", "cam-16", "cam-17"])
    assert.ok(container.querySelector('[data-camera-source-id="cam-10"][data-camera-standby="missing"]'))
    root.unmount()
  })
})

test("only tiles in the viewport go live, and a tile that leaves it is released after the grace period", async () => {
  const observers = []
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback
      this.targets = new Set()
      observers.push(this)
    }
    observe(target) {
      this.targets.add(target)
    }
    unobserve(target) {
      this.targets.delete(target)
    }
    disconnect() {
      this.targets.clear()
    }
  }

  try {
    await withDom(async (document) => {
      const camera = fakeCameraApi({maxSessions: 16})
      const {container, root} = await mount(document, {camera}, {cameras: inventedCameras(6), releaseGraceMs: 20})
      const tile = (id) => container.querySelector(`[data-camera-source-id="${id}"]`)
      const report = (id, isIntersecting) => observers[0].callback([{target: tile(id), isIntersecting}])

      assert.equal(open(camera).length, 0, "nothing is live before the observer reports")
      report("cam-0", true)
      report("cam-1", true)
      await flush()
      assert.deepEqual(openIds(camera), ["cam-0", "cam-1"])

      report("cam-0", false)
      await flush(1)
      assert.deepEqual(openIds(camera), ["cam-0", "cam-1"], "kept during the grace period")
      await flush(6)
      assert.deepEqual(openIds(camera), ["cam-1"])
      root.unmount()
    })
  } finally {
    delete globalThis.IntersectionObserver
  }
})
