import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import {renderToStaticMarkup} from "react-dom/server"

import {
  API_PROXY_CAPABILITY,
  buildDashboardProxyUrl,
  createDashboardProxyClient,
  DashboardProxyError,
  useDashboardProxy,
  useDashboardProxyAvailable,
} from "../src/proxy.js"
import {DashboardProvider} from "../src/react.js"

function render(host, api, Component) {
  let result
  function Probe() {
    result = Component()
    return null
  }
  renderToStaticMarkup(React.createElement(DashboardProvider, {host, api}, React.createElement(Probe)))
  return result
}

test("buildDashboardProxyUrl normalizes slashes, encodes slugs, and appends query params", () => {
  assert.equal(
    buildDashboardProxyUrl("custom-net", "/v1/sites/site-1", {window: "24h", tag: ["a", "b"], omit: null}),
    "/api/dashboards/custom-net/proxy/v1/sites/site-1?window=24h&tag=a&tag=b",
  )

  assert.equal(
    buildDashboardProxyUrl("horizon", "api/v1/asn/15169/routing-security", "?limit=25"),
    "/api/dashboards/horizon/proxy/api/v1/asn/15169/routing-security?limit=25",
  )

  assert.throws(() => buildDashboardProxyUrl("", "/v1/sites"), {code: "not_configured"})
  assert.throws(() => buildDashboardProxyUrl("custom-net", "///"), {code: "invalid_request"})
})

test("createDashboardProxyClient delegates to host api.proxy when present", async () => {
  const calls = []
  const api = {
    capabilityAllowed: (cap) => cap === API_PROXY_CAPABILITY,
    proxy: {
      allowed: () => true,
      url: (path, query) => `/host${path}?${new URLSearchParams(query).toString()}`,
      fetch: async (path, init) => {
        calls.push({kind: "fetch", path, init})
        return {ok: true, status: 200}
      },
      json: async (path, init) => {
        calls.push({kind: "json", path, init})
        return {delegated: true}
      },
    },
  }

  const client = createDashboardProxyClient({api, host: {instance: {route_slug: "custom-net"}}})
  assert.equal(client.allowed(), true)
  assert.equal(client.url("/v1/ping", {q: "1"}), "/host/v1/ping?q=1")
  assert.deepEqual(await client.json("/v1/ping"), {delegated: true})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].kind, "json")
})

test("createDashboardProxyClient falls back to fetch using host.instance.route_slug and handles JSON & errors", async () => {
  const requests = []
  const fakeFetch = async (url, init) => {
    requests.push({url, init})
    if (url.includes("empty")) {
      return {ok: true, status: 204, text: async () => ""}
    }
    if (url.includes("fail")) {
      return {ok: false, status: 403, text: async () => JSON.stringify({error: "forbidden"})}
    }
    return {ok: true, status: 200, text: async () => JSON.stringify({created: true})}
  }

  const client = createDashboardProxyClient({
    api: {capabilityAllowed: (cap) => cap === API_PROXY_CAPABILITY},
    host: {instance: {route_slug: "custom-net"}},
    fetch: fakeFetch,
  })

  assert.equal(client.allowed(), true)
  const created = await client.json("/v1/alerts", {method: "POST", body: {site_id: "s1"}})
  assert.deepEqual(created, {created: true})
  assert.equal(requests[0].url, "/api/dashboards/custom-net/proxy/v1/alerts")
  assert.equal(requests[0].init.method, "POST")
  assert.equal(requests[0].init.credentials, "same-origin")
  assert.equal(requests[0].init.body, JSON.stringify({site_id: "s1"}))
  assert.equal(requests[0].init.headers.get("content-type"), "application/json")
  assert.equal(requests[0].init.headers.get("accept"), "application/json")

  assert.equal(await client.json("/v1/empty"), null)

  await assert.rejects(client.json("/v1/fail"), (error) => {
    assert.ok(error instanceof DashboardProxyError)
    assert.equal(error.status, 403)
    assert.deepEqual(error.body, {error: "forbidden"})
    return true
  })
})

test("createDashboardProxyClient denies access when api.proxy capability is missing", async () => {
  const client = createDashboardProxyClient({
    api: {capabilityAllowed: () => false},
    host: {instance: {route_slug: "custom-net"}},
  })

  assert.equal(client.allowed(), false)
  assert.throws(() => client.url("/v1/sites"), {code: "capability_denied"})
  await assert.rejects(client.fetch("/v1/sites"), {code: "capability_denied"})
  await assert.rejects(client.json("/v1/sites"), {code: "capability_denied"})
})

test("React hooks expose availability and bound proxy client", () => {
  const host = {instance: {route_slug: "horizon"}}
  const allowedApi = {capabilityAllowed: (cap) => cap === API_PROXY_CAPABILITY}
  const deniedApi = {capabilityAllowed: () => false}

  assert.equal(render(host, allowedApi, useDashboardProxyAvailable), true)
  assert.equal(render(host, deniedApi, useDashboardProxyAvailable), false)

  const client = render(host, allowedApi, useDashboardProxy)
  assert.equal(
    client.url("/api/v1/asn/15169/routing-security"),
    "/api/dashboards/horizon/proxy/api/v1/asn/15169/routing-security",
  )
})
