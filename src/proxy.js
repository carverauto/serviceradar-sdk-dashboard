import {useMemo} from "react"

import {useDashboardApi, useDashboardHost} from "./react.js"

// Generic client for manifest-declared dashboard API proxies
// (`/api/dashboards/:slug/proxy/*path`). The ServiceRadar host enforces the
// manifest's route allowlist, RBAC permissions, host allowlist, SSRF checks,
// and server-side credential injection; these helpers give dashboard renderers
// a typed, capability-checked way to call their declared routes.

export const API_PROXY_CAPABILITY = "api.proxy"

export class DashboardProxyError extends Error {
  constructor(message, {status = null, body = null, code = "proxy_error"} = {}) {
    super(message)
    this.name = "DashboardProxyError"
    this.status = status
    this.body = body
    this.code = code
  }
}

function capabilityError(message = `dashboard capability is not approved: ${API_PROXY_CAPABILITY}`) {
  return new DashboardProxyError(message, {code: "capability_denied"})
}

function resolveRouteSlug(host) {
  return String(host?.instance?.route_slug || host?.instance?.slug || host?.route_slug || "").trim()
}

function hostAllowsCapability(api) {
  if (typeof api?.capabilityAllowed === "function") {
    return Boolean(api.capabilityAllowed(API_PROXY_CAPABILITY))
  }
  return true
}

export function buildDashboardProxyUrl(routeSlug, path, query) {
  const slug = String(routeSlug || "").trim()
  if (!slug) {
    throw new DashboardProxyError("dashboard instance route_slug is unavailable for api.proxy", {
      code: "not_configured",
    })
  }

  const cleanPath = String(path || "").trim().replace(/^\/+/, "")
  if (!cleanPath) {
    throw new DashboardProxyError("dashboard api.proxy path is required", {
      code: "invalid_request",
    })
  }

  const base = `/api/dashboards/${encodeURIComponent(slug)}/proxy/${cleanPath}`
  if (!query) return base

  if (typeof query === "string") {
    const trimmed = query.replace(/^\?/, "")
    return trimmed ? `${base}?${trimmed}` : base
  }

  const params = query instanceof URLSearchParams ? query : new URLSearchParams()
  if (!(query instanceof URLSearchParams) && typeof query === "object") {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue
      if (Array.isArray(value)) {
        for (const item of value) params.append(key, String(item))
      } else {
        params.set(key, String(value))
      }
    }
  }

  const qs = params.toString()
  return qs ? `${base}?${qs}` : base
}

function isPlainJsonBody(body) {
  return Boolean(
    body &&
      typeof body === "object" &&
      !(body instanceof FormData) &&
      !(body instanceof URLSearchParams) &&
      !(body instanceof Blob) &&
      !(body instanceof ArrayBuffer) &&
      !ArrayBuffer.isView(body),
  )
}

export function createDashboardProxyClient({api, host, fetch: fetchImpl} = {}) {
  const hostProxy = api?.proxy
  const slug = resolveRouteSlug(host)

  const allowed = () => {
    if (!hostAllowsCapability(api)) return false
    if (hostProxy && typeof hostProxy.allowed === "function") return Boolean(hostProxy.allowed())
    return slug.length > 0
  }

  const url = (path, query) => {
    if (!hostAllowsCapability(api)) throw capabilityError()
    if (hostProxy && typeof hostProxy.url === "function") {
      return hostProxy.url(path, query)
    }
    return buildDashboardProxyUrl(slug, path, query)
  }

  const proxyFetch = (path, init = {}) => {
    if (!hostAllowsCapability(api)) return Promise.reject(capabilityError())
    if (hostProxy && typeof hostProxy.fetch === "function") {
      return hostProxy.fetch(path, init)
    }

    const activeFetch = fetchImpl || globalThis.fetch
    if (typeof activeFetch !== "function") {
      return Promise.reject(
        new DashboardProxyError("fetch API is unavailable in this environment", {code: "unsupported"}),
      )
    }

    let requestUrl
    try {
      requestUrl = buildDashboardProxyUrl(slug, path, init?.query)
    } catch (error) {
      return Promise.reject(error)
    }

    const {query: _query, body, headers: rawHeaders, ...rest} = init || {}
    const method = String(rest.method || "GET").toUpperCase()
    const headers = new Headers(rawHeaders || {})

    let normalizedBody = body
    if (isPlainJsonBody(body)) {
      normalizedBody = JSON.stringify(body)
      if (!headers.has("content-type")) headers.set("content-type", "application/json")
    }

    if (
      method !== "GET" &&
      method !== "HEAD" &&
      !headers.has("x-csrf-token") &&
      typeof document !== "undefined" &&
      typeof document?.querySelector === "function"
    ) {
      const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content")
      if (csrfToken) headers.set("x-csrf-token", csrfToken)
    }

    return activeFetch(requestUrl, {
      credentials: "same-origin",
      ...rest,
      method,
      headers,
      ...(normalizedBody !== undefined ? {body: normalizedBody} : {}),
    })
  }

  const json = async (path, init = {}) => {
    if (!hostAllowsCapability(api)) throw capabilityError()
    if (hostProxy && typeof hostProxy.json === "function") {
      return hostProxy.json(path, init)
    }

    const headers = new Headers(init?.headers || {})
    if (!headers.has("accept")) headers.set("accept", "application/json")

    const response = await proxyFetch(path, {...init, headers})
    if (response.status === 204) return null

    const text = await response.text()
    let parsed = null
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }

    if (!response.ok) {
      throw new DashboardProxyError(`dashboard proxy request failed with status ${response.status}`, {
        status: response.status,
        body: parsed,
        code: "http_error",
      })
    }

    return parsed
  }

  return {
    allowed,
    url,
    fetch: proxyFetch,
    json,
  }
}

export function useDashboardProxyAvailable() {
  const api = useDashboardApi()
  const host = useDashboardHost()
  return useMemo(() => createDashboardProxyClient({api, host}).allowed(), [api, host])
}

export function useDashboardProxy() {
  const api = useDashboardApi()
  const host = useDashboardHost()
  return useMemo(() => createDashboardProxyClient({api, host}), [api, host])
}
