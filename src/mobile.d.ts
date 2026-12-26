// The mobile view of a dashboard package. The `Mobile*` types are the stored
// form (snake_case), which can also be written by hand; the `*Options` types are
// what the helpers accept (camelCase).

// Stored form

export type MobileColorName = "ok" | "warning" | "critical" | "unknown" | "brand" | "ink" | "muted"

/** A colour name that follows the app's theme, or one `#rrggbb` colour per theme. */
export type MobileColor = MobileColorName | {light: string; dark: string}

/** Names of the longitude and latitude fields, in that order. */
export type MobilePosition = readonly [longitudeField: string, latitudeField: string]

export type MobileScalar = string | number | boolean

/** Filters added to a frame's query. `"$name"` is the value of a variable; an empty one adds no filter. */
export type MobileWhere = Record<string, MobileScalar>

export interface MobileVariable {
  label?: string
  type?: "string" | "integer" | "number" | "boolean"
  options?: MobileScalar[]
  /** Defaults to the first of `options`. */
  default?: MobileScalar
}

export interface MobileLink {
  type: "device" | "alert" | "dashboard"
  /** The field that holds the id to open. */
  field: string
}

export interface MobileSheet {
  title_field: string
  fields?: string[]
  link?: MobileLink
}

export interface MobileCluster {
  radius_pixels?: number
  disable_at_zoom?: number
  aggregate_fields?: string[]
  fill_color?: MobileColor
}

export interface MobileLayerCommon {
  id: string
  frame: string
  where?: MobileWhere
  min_zoom?: number
  max_zoom?: number
  sheet?: MobileSheet
}

export interface MobileScatterLayer extends MobileLayerCommon {
  type: "scatterplot"
  position: MobilePosition
  fill_color?: MobileColor
  fill_color_field?: string
  fill_color_map?: Record<string, MobileColor>
  default_fill_color?: MobileColor
  radius?: number
  radius_field?: string
  radius_min?: number
  radius_max?: number
  radius_scale?: number
  radius_sqrt?: boolean
  cluster?: MobileCluster
}

export interface MobileLayerColor {
  color?: MobileColor
  color_field?: string
  color_map?: Record<string, MobileColor>
  default_color?: MobileColor
}

export interface MobileTextLayer extends MobileLayerCommon, MobileLayerColor {
  type: "text"
  position: MobilePosition
  text_field: string
  size?: number
}

export interface MobileConnectionLayer extends MobileLayerCommon, MobileLayerColor {
  type: "line" | "arc"
  source_position: MobilePosition
  target_position: MobilePosition
  width?: number
}

export type MobileLayer = MobileScatterLayer | MobileTextLayer | MobileConnectionLayer

export interface MobileMapView {
  longitude: number
  latitude: number
  zoom: number
}

export interface MobileMapPanel {
  title: string
  visual_type: "map"
  section?: string
  layers: MobileLayer[]
  fit?: boolean
  view?: MobileMapView
  layout?: Record<string, unknown> | null
}

export type MobilePanelType =
  | "table"
  | "stat"
  | "count"
  | "gauge"
  | "availability"
  | "line"
  | "area"
  | "bar"
  | "category"
  | "status_list"
  | "pivot"
  | "kpi_grid"

/** Any panel but a map. It has either `frame` or `srql_query`. */
export interface MobileDataPanel {
  title: string
  visual_type: MobilePanelType
  section?: string
  frame?: string
  where?: MobileWhere
  srql_query?: string
  sheet?: MobileSheet
  data_binding?: Record<string, unknown> | null
  display_config?: Record<string, unknown> | null
  visual_config?: Record<string, unknown> | null
  layout?: Record<string, unknown> | null
  [key: string]: unknown
}

export type MobilePanel = MobileMapPanel | MobileDataPanel

/** The manifest's `mobile_view`. */
export interface MobileView {
  version: 1
  variables?: Record<string, MobileVariable>
  default_time_range?: string | null
  panels: MobilePanel[]
}

// Helpers

export interface MobileViewOptions {
  variables?: Record<string, MobileVariable>
  /** For example `"last_24h"`. */
  defaultTimeRange?: string
  /** 1 to 24 panels, in the order the phone shows them. */
  panels: MobilePanel[]
}

export declare function defineMobileView(options: MobileViewOptions): MobileView

export interface MobileColorByValue {
  by: "value"
  field: string
  map: Record<string, MobileColor>
  default?: MobileColor
}

export interface MobileSizeByNumberOptions {
  min?: number
  max?: number
  scale?: number
  /** Size by the square root of the number, so that areas compare. On by default. */
  sqrt?: boolean
}

export interface MobileSizeByNumber extends MobileSizeByNumberOptions {
  by: "number"
  field: string
}

/** A colour per value of `field`. Values not in `map` get `defaultColor`, else `"unknown"`. */
export declare function byValue(
  field: string,
  map: Record<string, MobileColor>,
  defaultColor?: MobileColor,
): MobileColorByValue

export declare function byNumber(field: string, options?: MobileSizeByNumberOptions): MobileSizeByNumber

export declare function device(field: string): MobileLink
export declare function alert(field: string): MobileLink
export declare function dashboard(field: string): MobileLink

export interface MobileSheetOptions {
  /** The field shown as the title. */
  title: string
  fields?: string[]
  link?: MobileLink
}

export interface MobileClusterOptions {
  radiusPixels?: number
  disableAtZoom?: number
  /** Fields that each cluster adds up. */
  sum?: string[]
  color?: MobileColor
}

export interface MobileLayerOptions {
  /** A `data_frames` id. The frame must declare `limit`. */
  frame: string
  where?: MobileWhere
  minZoom?: number
  maxZoom?: number
  /** What a tap shows. */
  sheet?: MobileSheetOptions
  color?: MobileColor | MobileColorByValue
}

export interface MobileScatterOptions extends MobileLayerOptions {
  position: MobilePosition
  radius?: number | MobileSizeByNumber
  cluster?: MobileClusterOptions
}

export interface MobileTextOptions extends MobileLayerOptions {
  position: MobilePosition
  /** The field that holds the label. */
  text: string
  size?: number
}

export interface MobileConnectionOptions extends MobileLayerOptions {
  sourcePosition: MobilePosition
  targetPosition: MobilePosition
  width?: number
}

export declare function scatter(id: string, options: MobileScatterOptions): MobileScatterLayer
export declare function text(id: string, options: MobileTextOptions): MobileTextLayer
export declare function line(id: string, options: MobileConnectionOptions): MobileConnectionLayer
export declare function arc(id: string, options: MobileConnectionOptions): MobileConnectionLayer

export interface MobileMapOptions {
  /** 1 to 6 layers, drawn in this order. */
  layers: MobileLayer[]
  /** Show all points when the map opens. On by default; `view` is only used when this is false. */
  fit?: boolean
  view?: MobileMapView
  /** Optional section heading grouping adjacent panels (max 40 characters). */
  section?: string
}

export declare function map(title: string, options: MobileMapOptions): MobileMapPanel

/** Rows come from a package frame or from the panel's own query. */
export type MobilePanelSource =
  | {frame: string; where?: MobileWhere; query?: undefined}
  | {query: string; frame?: undefined; where?: undefined}

export type MobilePanelOptions<Own> = MobilePanelSource & Own & {caption?: string; section?: string}

export type MobileAggregate = "sum" | "avg" | "min" | "max" | "count"

export type MobileThresholdDirection = "lower_is_better" | "higher_is_better"

export interface MobileThresholdBand {
  direction?: MobileThresholdDirection
  warning: number
  critical: number
}

export interface MobileThreshold {
  /** The value or percentage from which `tone` applies. */
  value: number
  tone: "success" | "warning" | "error" | "info" | "primary"
  label?: string
}

export type MobileThresholds = MobileThreshold[] | MobileThresholdBand

export declare function thresholdBand(options: MobileThresholdBand): MobileThresholdBand

export interface MobileStatOptions {
  value?: string
  aggregate?: MobileAggregate
  /** The text beside the number. Defaults to the panel's title. */
  label?: string
  unit?: string
  thresholds?: MobileThresholds
}

export interface MobileRatioOptions {
  value?: string
  numerator?: string
  denominator?: string
  /** For rows such as `is_available, count`: the field that says which rows count as available. */
  labelField?: string
  label?: string
  unit?: string
  thresholds?: MobileThreshold[]
}

export interface MobileSeriesField {
  field: string
  label?: string
}

export type MobileSeriesEntry = string | MobileSeriesField

export type MobileSeriesOptions = {
  time?: string
  unit?: string
  thresholds?: MobileThreshold[]
} & (
  | {value?: string; series?: undefined}
  | {series: MobileSeriesEntry[]; value?: undefined}
)

export interface MobileCategoryOptions {
  labelField?: string
  value?: string
  unit?: string
  thresholds?: MobileThresholds
}

export interface MobileStatusListOptions {
  labelField?: string
  status?: string
  /** A field shown as the detail of each entry. */
  value?: string
}

export interface MobilePivotOptions {
  row?: string
  column?: string
  value?: string
  aggregate?: MobileAggregate
}

export interface MobileTableColumn {
  field: string
  label?: string
  /** A dotted path into a field that holds an object. */
  path?: string
  unit?: string
  thresholds?: MobileThresholds
}

export interface MobileTableOptions {
  /** Defaults to all fields. */
  columns?: Array<string | MobileTableColumn>
  /** Row detail sheet opened on tap. */
  sheet?: MobileSheetOptions
}

export interface MobileKpiItem {
  field: string
  label?: string
  unit?: string
  aggregate?: MobileAggregate
  caption?: string
  thresholds?: MobileThresholds
}

export interface MobileKpiGridOptions {
  /** 1 to 12 KPI items. */
  items: Array<string | MobileKpiItem>
}

export type MobilePanelHelper<Own> = (title: string, options: MobilePanelOptions<Own>) => MobileDataPanel

export declare const stat: MobilePanelHelper<MobileStatOptions>
export declare const count: MobilePanelHelper<MobileStatOptions>
export declare const gauge: MobilePanelHelper<MobileRatioOptions>
export declare const availability: MobilePanelHelper<MobileRatioOptions>
export declare const lineChart: MobilePanelHelper<MobileSeriesOptions>
export declare const areaChart: MobilePanelHelper<MobileSeriesOptions>
export declare const barChart: MobilePanelHelper<MobileCategoryOptions>
export declare const categoryChart: MobilePanelHelper<MobileCategoryOptions>
export declare const statusList: MobilePanelHelper<MobileStatusListOptions>
export declare const pivot: MobilePanelHelper<MobilePivotOptions>
export declare const table: MobilePanelHelper<MobileTableOptions>
export declare function kpiGrid(title: string, options: MobilePanelOptions<MobileKpiGridOptions>): MobileDataPanel
