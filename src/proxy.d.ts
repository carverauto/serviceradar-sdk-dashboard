import type {DashboardApi, DashboardHost} from "./react.js"

export declare const API_PROXY_CAPABILITY: "api.proxy"

export type DashboardProxyQueryValue = string | number | boolean | null | undefined

export type DashboardProxyQuery =
  | string
  | URLSearchParams
  | Record<string, DashboardProxyQueryValue | Array<string | number | boolean>>

export interface DashboardProxyRequestInit extends Omit<RequestInit, "body"> {
  query?: DashboardProxyQuery
  body?: BodyInit | Record<string, unknown> | unknown[] | null
}

export declare class DashboardProxyError extends Error {
  status: number | null
  body: unknown
  code: string
  constructor(message: string, options?: {status?: number | null; body?: unknown; code?: string})
}

export interface DashboardProxyApi {
  allowed(): boolean
  url(path: string, query?: DashboardProxyQuery): string
  fetch(path: string, init?: DashboardProxyRequestInit): Promise<Response>
  json<T = unknown>(path: string, init?: DashboardProxyRequestInit): Promise<T | null>
}

export declare function buildDashboardProxyUrl(
  routeSlug: string,
  path: string,
  query?: DashboardProxyQuery,
): string

export declare function createDashboardProxyClient(options?: {
  api?: DashboardApi | null
  host?: DashboardHost | null
  fetch?: typeof globalThis.fetch
}): DashboardProxyApi

export declare function useDashboardProxyAvailable(): boolean
export declare function useDashboardProxy(): DashboardProxyApi
