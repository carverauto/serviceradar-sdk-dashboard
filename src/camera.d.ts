import type {CSSProperties, ReactElement, ReactNode, Ref, RefCallback} from "react"

import type {DashboardApi} from "./react.js"

export const CAMERA_STREAM_VIEW_CAPABILITY: "camera.stream.view"
export const CAMERA_RECORDINGS_VIEW_CAPABILITY: "camera.recordings.view"
export const CAMERA_SNAPSHOT_VIEW_CAPABILITY: "camera.snapshot.view"
/** Live tiles allowed when the host issues no live budget. */
export const DEFAULT_MAX_CAMERA_TILES: 9
export const DEFAULT_CAMERA_PAGE_SIZE: 9
export const DEFAULT_RELEASE_GRACE_MS: 30000

export type CameraState =
  | "idle"
  | "requesting"
  | "connecting"
  | "activating"
  | "playing"
  | "suspended"
  | "unauthorized"
  | "limited"
  | "unavailable"
  | "removed"
  | "failed"
  | "closed"

export const CAMERA_STATES: Readonly<{
  IDLE: "idle"
  REQUESTING: "requesting"
  CONNECTING: "connecting"
  ACTIVATING: "activating"
  PLAYING: "playing"
  SUSPENDED: "suspended"
  UNAUTHORIZED: "unauthorized"
  LIMITED: "limited"
  UNAVAILABLE: "unavailable"
  REMOVED: "removed"
  FAILED: "failed"
  CLOSED: "closed"
}>

/** A camera source and stream profile, as listed by the camera-source frame or a camera set. */
export interface CameraRef {
  camera_source_id: string
  stream_profile_id: string
  label?: string
  /** Set on camera-set entries. Missing cameras never take a live slot. */
  lifecycle_state?: CameraLifecycleState
  [key: string]: unknown
}

/** Retired cameras are never returned to a package. */
export type CameraLifecycleState = "active" | "missing"

export type CameraApiErrorCode =
  | "capability_denied"
  | "permission_denied"
  | "session_limit"
  | "live_budget_exhausted"
  | "camera_retired"
  | "invalid_request"

export interface CameraStateEvent {
  state: string
  reason?: string
  message?: string
  relay_session_id?: string | null
}

/** The handle `api.camera.open` returns; the host owns the relay session behind it. */
export interface DashboardCameraHandle {
  readonly camera_source_id: string
  readonly stream_profile_id: string
  readonly state: string | null
  readonly relaySessionId: string | null
  attach(element: Element): DashboardCameraHandle
  onState(listener: (event: CameraStateEvent) => void): () => void
  suspend(): void
  resume(): void
  close(): void
}

/** One camera of a resolved set. */
export interface CameraSetEntry extends CameraRef {
  device_uid?: string
  availability_status?: string
  missing_since?: string | null
}

/** `api.camera.resolveSet` request: exactly one of `query` or `wall_id`. */
export type CameraSetRequest =
  | {query: string; page: {limit: number; cursor: string | null}}
  | {wall_id: string; panel_id?: string; page: {limit: number; cursor: string | null}}

export interface CameraSetPage {
  cameras: CameraSetEntry[]
  pagination?: {next_cursor?: string | null; [key: string]: unknown}
  total_count?: number
}

/** `api.camera.budget()` result: the viewer's live session limit. */
export interface CameraLiveBudgetResult {
  limit: number
  [key: string]: unknown
}

/** A host-rendered view (wall, playback or poster) mounted into a package element. */
export interface CameraViewHandle {
  onState?(listener: (event: CameraViewEvent) => void): () => void
  close?(): void
}

export interface CameraViewEvent {
  state: CameraViewState | string
  reason?: string
  message?: string
  /** Posters: when the still was taken (ISO-8601). */
  captured_at?: string
  [key: string]: unknown
}

export interface CameraPlaybackRangeIso {
  start: string | null
  end: string | null
}

/** Host camera API, present when the package declares `camera.stream.view`. */
export interface DashboardCameraApi {
  /** Concurrent sessions one renderer may hold. */
  readonly maxSessions: number
  allowed(): boolean
  open(request: {camera_source_id: string; stream_profile_id: string; label?: string}): DashboardCameraHandle
  activeCount(): number
  resolveSet?(request: CameraSetRequest): CameraSetPage | Promise<CameraSetPage>
  budget?(): CameraLiveBudgetResult | Promise<CameraLiveBudgetResult>
  /** Needs `camera.stream.view`. */
  wall?(element: Element, wallId: string): CameraViewHandle | void
  /** Needs `camera.recordings.view`. */
  playback?(element: Element, cameraSourceId: string, range: CameraPlaybackRangeIso): CameraViewHandle | void
  /** Needs `camera.snapshot.view`. */
  snapshot?(element: Element, cameraSourceId: string): CameraViewHandle | void
}

export interface CameraStreamSnapshot {
  state: CameraState | string
  error: {code: CameraApiErrorCode | string; message: string} | null
  relaySessionId: string | null
}

export interface CameraStreamController {
  readonly snapshot: CameraStreamSnapshot
  attach(element: Element | null): void
  open(): void
  close(): void
}

export function createCameraStreamController(options: {
  api: DashboardApi & {camera?: DashboardCameraApi}
  camera: CameraRef
  onChange?(snapshot: CameraStreamSnapshot): void
}): CameraStreamController

export function cameraStateLabel(state: string): string
export function cameraKey(camera: CameraRef): string
export function cameraGridColumns(count: number): number

/** True when the host offers the camera API and the viewer may use it. */
export function useCameraAvailable(): boolean

export interface CameraStream extends CameraStreamSnapshot {
  /** Attach to the element the stream should render into. */
  ref: RefCallback<Element>
  close(): void
}

export function useCameraStream(camera: CameraRef | null | undefined, options?: {enabled?: boolean}): CameraStream

export type CameraTileStandby = "offscreen" | "budget" | "missing"

export interface CameraTileProps {
  camera: CameraRef
  /** React 19 ref to the tile's root element. */
  ref?: Ref<HTMLDivElement>
  enabled?: boolean
  /** Why the tile is not live; labels the idle tile. */
  standby?: CameraTileStandby | null
  className?: string
  style?: CSSProperties
  selected?: boolean
  onSelect?(camera: CameraRef): void
  onStateChange?(state: CameraState | string, stream: CameraStream): void
  children?: ReactNode | ((stream: CameraStream) => ReactNode)
}

/** Shows the camera's poster while not playing when the package declares `camera.snapshot.view`. */
export function CameraTile(props: CameraTileProps): ReactElement

export function cameraLiveEligible(camera: CameraRef | null | undefined): boolean

export interface CameraGridProps {
  /** A list the package already has, paged locally. Ignored when `query` or `wallId` is set. */
  cameras?: CameraRef[]
  /** An `in:cameras` SRQL query the host resolves one page at a time. */
  query?: string
  /** A saved wall whose camera grid the host resolves one page at a time. */
  wallId?: string
  /** One camera grid of a wall with several. */
  panelId?: string
  /** Tiles per page (default 9). */
  pageSize?: number
  /** Packages written for 0.5: same as `pageSize`. */
  maxTiles?: number
  /** Lower cap on live tiles; the viewer's live budget always applies. */
  maxLive?: number
  /** How long a live tile that scrolled off screen keeps its session. Read on mount. */
  releaseGraceMs?: number
  columns?: number
  gap?: string
  enabled?: boolean
  showPager?: boolean
  className?: string
  style?: CSSProperties
  tileStyle?: CSSProperties
  /** `cameraKey()` of the selected tile. */
  selectedKey?: string | null
  /** Selecting a tile that is not live also promotes it to live. */
  onSelect?(camera: CameraRef): void
  renderOverlay?(camera: CameraRef, stream: CameraStream): ReactNode
}

export function CameraGrid(props: CameraGridProps): ReactElement

export interface CameraSetOptions {
  query?: string
  wallId?: string
  panelId?: string
  pageSize?: number
  enabled?: boolean
}

export interface CameraSetState {
  cameras: CameraSetEntry[]
  loading: boolean
  error: (Error & {code?: string}) | null
  /** Zero-based. */
  pageIndex: number
  hasNext: boolean
  hasPrev: boolean
  totalCount: number | null
}

export interface CameraSet extends CameraSetState {
  pageSize: number
  next(): Promise<CameraSetState> | undefined
  prev(): Promise<CameraSetState> | undefined
  reload(): Promise<CameraSetState> | undefined
}

export function useCameraSet(options: CameraSetOptions): CameraSet

export function cameraSetRequest(options: CameraSetOptions & {cursor?: string | null}): CameraSetRequest

export interface CameraSetPager {
  readonly state: CameraSetState
  load(): Promise<CameraSetState>
  reload(): Promise<CameraSetState>
  next(): Promise<CameraSetState>
  prev(): Promise<CameraSetState>
  dispose(): void
}

export function createCameraSetPager(
  options: CameraSetOptions & {api: DashboardApi; onChange?(state: CameraSetState): void}
): CameraSetPager

export interface CameraLiveBudget {
  limit: number
  /** "host" when `api.camera.budget()` issued it; "fallback" means `maxSessions` or nine. */
  source: "host" | "fallback"
  error: unknown
}

export function readCameraLiveBudget(api: DashboardApi): Promise<CameraLiveBudget>
/** `limit` is 0 while a host budget is loading. */
export function useCameraLiveBudget(): CameraLiveBudget & {loading: boolean}

export interface LiveAdmission {
  live(): Set<string>
  setTiles(tiles: Array<{key: string; eligible: boolean}>): void
  setLimit(limit: number): void
  setVisible(key: string, visible: boolean): void
  promote(key: string): void
  dispose(): void
}

export function createLiveAdmission(options?: {
  limit?: number
  graceMs?: number
  onChange?(live: Set<string>): void
  setTimer?(fn: () => void, ms: number): unknown
  clearTimer?(id: unknown): void
}): LiveAdmission

export type CameraViewState =
  | "idle"
  | "loading"
  | "ready"
  | "playing"
  | "paused"
  | "unauthorized"
  | "unavailable"
  | "removed"
  | "failed"
  | "closed"

export const CAMERA_VIEW_STATES: Readonly<{
  IDLE: "idle"
  LOADING: "loading"
  READY: "ready"
  PLAYING: "playing"
  PAUSED: "paused"
  UNAUTHORIZED: "unauthorized"
  UNAVAILABLE: "unavailable"
  REMOVED: "removed"
  FAILED: "failed"
  CLOSED: "closed"
}>

export function cameraViewStateLabel(state: string): string

export interface CameraViewSnapshot {
  state: CameraViewState | string
  error: {code: string; message: string} | null
  /** The host's latest state event. */
  detail: CameraViewEvent | null
}

export interface CameraView extends CameraViewSnapshot {
  ref: RefCallback<Element>
  close(): void
}

export interface CameraViewController {
  readonly snapshot: CameraViewSnapshot
  mount(element: Element): void
  close(): void
}

export function createCameraViewController(options: {
  api: DashboardApi
  method: "wall" | "playback" | "snapshot"
  capability: string
  args?: unknown[]
  onChange?(snapshot: CameraViewSnapshot): void
}): CameraViewController

export type CameraPlaybackRange = {start: string | Date; end: string | Date}

export function cameraPlaybackRange(range: CameraPlaybackRange | null | undefined): CameraPlaybackRangeIso

/** True when the package declares `camera.snapshot.view` and the host offers posters. */
export function useCameraSnapshotAvailable(): boolean
/** True when the package declares `camera.recordings.view` and the host offers playback. */
export function useCameraPlaybackAvailable(): boolean

export function useCameraPoster(cameraSourceId: string | null | undefined, options?: {enabled?: boolean}): CameraView
export function useCameraPlayback(
  cameraSourceId: string | null | undefined,
  range: CameraPlaybackRange | null | undefined,
  options?: {enabled?: boolean}
): CameraView
export function useCameraWall(wallId: string | null | undefined, options?: {enabled?: boolean}): CameraView

interface CameraViewProps {
  enabled?: boolean
  className?: string
  style?: CSSProperties
  children?: ReactNode | ((view: CameraView) => ReactNode)
}

export function CameraPoster(props: CameraViewProps & {cameraSourceId: string; showStatus?: boolean}): ReactElement
export function CameraPlayback(
  props: CameraViewProps & {cameraSourceId: string; start: string | Date; end: string | Date}
): ReactElement
/** Unmounting closes every session the wall opened. */
export function CameraWall(props: CameraViewProps & {wallId: string}): ReactElement
