import assert from "node:assert/strict"
import test from "node:test"

import {cameraSetRequest, createCameraSetPager, readCameraLiveBudget} from "../src/camera-set.js"
import {fakeCameraApi, inventedCameras} from "./camera-fakes.mjs"

test("set requests carry exactly one selector and a page", () => {
  assert.deepEqual(cameraSetRequest({query: " in:cameras group:T1 ", pageSize: 25}), {
    query: "in:cameras group:T1",
    page: {limit: 25, cursor: null},
  })
  assert.deepEqual(cameraSetRequest({wallId: "wall-1", panelId: "grid-2", cursor: "c2"}), {
    wall_id: "wall-1",
    panel_id: "grid-2",
    page: {limit: 9, cursor: "c2"},
  })

  for (const options of [{}, {query: "in:cameras", wallId: "wall-1"}, {query: "  "}]) {
    assert.throws(() => cameraSetRequest(options), {code: "invalid_request"})
  }
})

test("the pager walks pages by host cursor and goes back with the cursor it was given", async () => {
  const camera = fakeCameraApi({cameras: inventedCameras(60, {missing: [26]})})
  const pager = createCameraSetPager({api: {camera}, query: "in:cameras group:T1", pageSize: 25})

  let state = await pager.load()
  assert.deepEqual(state.cameras.map((entry) => entry.camera_source_id), inventedCameras(25).map((entry) => entry.camera_source_id))
  assert.equal(state.hasNext, true)
  assert.equal(state.hasPrev, false)
  assert.equal(state.totalCount, 60)

  state = await pager.next()
  assert.equal(state.pageIndex, 1)
  assert.equal(state.cameras[0].camera_source_id, "cam-25")
  assert.equal(state.cameras[1].lifecycle_state, "missing", "missing cameras stay listed with their state")

  state = await pager.next()
  assert.equal(state.cameras.length, 10)
  assert.equal(state.hasNext, false)

  state = await pager.prev()
  assert.equal(state.pageIndex, 1)
  assert.deepEqual(
    camera.setRequests.map((request) => request.page.cursor),
    [null, "25", "50", "25"]
  )
})

test("a page that resolves after a newer request is dropped", async () => {
  const pending = []
  const camera = {resolveSet: (request) => new Promise((resolve) => pending.push({request, resolve}))}
  const pager = createCameraSetPager({api: {camera}, wallId: "wall-1", pageSize: 4})

  const first = pager.load()
  const second = pager.reload()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(pending.length, 2)
  pending[1].resolve({cameras: inventedCameras(1), pagination: {next_cursor: null}})
  await second
  pending[0].resolve({cameras: inventedCameras(4), pagination: {next_cursor: "4"}})
  await first

  assert.equal(pager.state.cameras.length, 1)
  assert.equal(pager.state.hasNext, false)
})

test("a host without resolveSet or a host refusal surfaces as the pager error", async () => {
  let state = await createCameraSetPager({api: {camera: {}}, query: "in:cameras"}).load()
  assert.equal(state.error.code, "capability_denied")

  const refusal = Object.assign(new Error("not allowed"), {code: "permission_denied"})
  const camera = {resolveSet: () => Promise.reject(refusal)}
  state = await createCameraSetPager({api: {camera}, query: "in:cameras"}).load()
  assert.equal(state.error, refusal)
  assert.equal(state.loading, false)
})

test("the live budget comes from the host, capped by the renderer limit, else nine", async () => {
  assert.deepEqual(await readCameraLiveBudget({camera: fakeCameraApi({budget: 16, maxSessions: 64})}), {
    limit: 16,
    source: "host",
    error: null,
  })
  assert.equal((await readCameraLiveBudget({camera: fakeCameraApi({budget: 16, maxSessions: 4})})).limit, 4)
  assert.equal((await readCameraLiveBudget({camera: fakeCameraApi({budget: 0})})).limit, 0)

  const older = await readCameraLiveBudget({camera: {open() {}}})
  assert.deepEqual(older, {limit: 9, source: "fallback", error: null})

  const failure = new Error("budget unavailable")
  const failed = await readCameraLiveBudget({camera: {budget: () => Promise.reject(failure)}})
  assert.deepEqual(failed, {limit: 9, source: "fallback", error: failure})
})

test("without an issued budget a higher renderer cap still allows only nine, and a lower one or zero wins", async () => {
  const limit = async (camera) => (await readCameraLiveBudget({camera})).limit
  const reject = () => Promise.reject(new Error("budget unavailable"))

  assert.equal(await limit({open() {}, maxSessions: 64}), 9)
  assert.equal(await limit({open() {}, maxSessions: 4}), 4)
  assert.equal(await limit({open() {}, maxSessions: 0}), 0)
  assert.equal(await limit({maxSessions: 64, budget: () => ({limit: "lots"})}), 9, "an invalid budget")
  assert.equal(await limit({maxSessions: 64, budget: () => ({limit: null})}), 9, "no limit is not a zero budget")
  assert.equal(await limit({maxSessions: 64, budget: () => ({limit: "4"})}), 9, "a numeric string is not a budget")
  assert.equal(await limit({maxSessions: 64, budget: reject}), 9, "a rejected budget")
  assert.equal(await limit({maxSessions: 0, budget: reject}), 0)
  assert.equal(await limit({maxSessions: 0, budget: () => ({limit: 16})}), 0, "an issued budget is capped by zero")
})
