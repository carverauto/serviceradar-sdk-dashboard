// Helpers that write a dashboard package's mobile view, the manifest's
// `mobile_view`. A mobile view is data: the helpers return plain JSON, and the
// CLI and the server check it against the package's frames and the limits.
// The checks here only catch what would otherwise be lost without a message:
// a misspelt or missing option, or code where data is expected.

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function checkOptions(where, options, allowed, required = []) {
  if (!isObject(options)) throw new TypeError(`${where}: options must be an object`)
  for (const name of Object.keys(options)) {
    if (!allowed.includes(name)) {
      throw new TypeError(`${where}: unknown option "${name}"; known options: ${allowed.join(", ")}`)
    }
  }
  for (const name of required) {
    if (options[name] === undefined || options[name] === null || options[name] === "") {
      throw new TypeError(`${where}: missing option "${name}"`)
    }
  }
}

function checkName(helper, argument, value) {
  if (typeof value !== "string" || value === "") {
    throw new TypeError(`${helper}: ${argument} must be a non-empty string`)
  }
}

function checkList(where, name, value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(`${where}: option "${name}" must be a non-empty array`)
  }
}

// `names` maps option names to stored keys. Options that are not set are left
// out, so the stored view says only what the author said.
function rename(options, names) {
  const stored = {}
  for (const [name, key] of Object.entries(names)) {
    if (options[name] !== undefined) stored[key] = options[name]
  }
  return stored
}

// Colours and sizes

function colorLiteral(where, name, value) {
  if (typeof value === "string" && value !== "") return value
  if (!isObject(value) || value.by !== undefined) {
    throw new TypeError(`${where}: option "${name}" must be a colour name or {light, dark}`)
  }
  checkOptions(`${where}: ${name}`, value, ["light", "dark"], ["light", "dark"])
  return {light: value.light, dark: value.dark}
}

function checkRuleField(where, rule) {
  if (typeof rule.field !== "string" || rule.field === "") {
    throw new TypeError(`${where}: option "field" must be a non-empty string`)
  }
}

function checkColorRule(where, rule) {
  checkOptions(where, rule, ["by", "field", "map", "default"])
  checkRuleField(where, rule)
  if (!isObject(rule.map) || Object.keys(rule.map).length === 0) {
    throw new TypeError(`${where}: option "map" must name a colour for at least one value`)
  }
}

function checkSizeRule(where, rule) {
  checkOptions(where, rule, ["by", "field", "min", "max", "scale", "sqrt"])
  checkRuleField(where, rule)
}

export function byValue(field, map, defaultColor) {
  const rule = {by: "value", field, map, default: defaultColor}
  checkColorRule("byValue", rule)
  return rule
}

export function byNumber(field, options = {}) {
  checkOptions("byNumber", options, ["min", "max", "scale", "sqrt"])
  const rule = {by: "number", field, ...options}
  checkSizeRule("byNumber", rule)
  return rule
}

function color(where, key, value) {
  if (value === undefined) return {}
  if (value?.by !== "value") return {[key]: colorLiteral(where, "color", value)}
  checkColorRule(`${where}: color`, value)

  const map = {}
  for (const [name, literal] of Object.entries(value.map)) {
    map[name] = colorLiteral(where, `color.${name}`, literal)
  }
  const stored = {[`${key}_field`]: value.field, [`${key}_map`]: map}
  if (value.default !== undefined) {
    stored[`default_${key}`] = colorLiteral(where, "color default", value.default)
  }
  return stored
}

function radius(where, value) {
  if (value === undefined) return {}
  if (typeof value === "number") return {radius: value}
  if (value?.by !== "number") {
    throw new TypeError(`${where}: option "radius" must be a number or byNumber(field)`)
  }
  checkSizeRule(`${where}: radius`, value)
  return rename(value, {
    field: "radius_field",
    min: "radius_min",
    max: "radius_max",
    scale: "radius_scale",
    sqrt: "radius_sqrt",
  })
}

// Links and the detail sheet

function link(type) {
  return (field) => {
    checkName(type, "field", field)
    return {type, field}
  }
}

export const device = link("device")
export const alert = link("alert")
export const dashboard = link("dashboard")

function sheet(where, options) {
  if (options === undefined) return {}
  checkOptions(`${where}: sheet`, options, ["title", "fields", "link"], ["title"])
  if (options.link !== undefined) {
    checkOptions(`${where}: sheet link`, options.link, ["type", "field"], ["type", "field"])
  }
  return {sheet: rename(options, {title: "title_field", fields: "fields", link: "link"})}
}

// Map layers

const LAYER_OPTIONS = ["frame", "where", "minZoom", "maxZoom", "sheet"]

function layer(helper, type, id, options, own, required) {
  checkName(helper, "id", id)
  const where = `${helper}("${id}")`
  checkOptions(where, options, [...LAYER_OPTIONS, ...own], ["frame", ...required])
  return {
    where,
    common: {
      id,
      type,
      ...rename(options, {frame: "frame", where: "where", minZoom: "min_zoom", maxZoom: "max_zoom"}),
      ...sheet(where, options.sheet),
    },
  }
}

function cluster(where, options) {
  if (options === undefined) return {}
  checkOptions(`${where}: cluster`, options, ["radiusPixels", "disableAtZoom", "sum", "color"])
  const stored = rename(options, {
    radiusPixels: "radius_pixels",
    disableAtZoom: "disable_at_zoom",
    sum: "aggregate_fields",
  })
  if (options.color !== undefined) {
    stored.fill_color = colorLiteral(`${where}: cluster`, "color", options.color)
  }
  return {cluster: stored}
}

export function scatter(id, options) {
  const own = ["position", "color", "radius", "cluster"]
  const {where, common} = layer("scatter", "scatterplot", id, options, own, ["position"])
  return {
    ...common,
    position: options.position,
    ...color(where, "fill_color", options.color),
    ...radius(where, options.radius),
    ...cluster(where, options.cluster),
  }
}

export function text(id, options) {
  const own = ["position", "text", "size", "color"]
  const {where, common} = layer("text", "text", id, options, own, ["position", "text"])
  return {
    ...common,
    ...rename(options, {position: "position", text: "text_field", size: "size"}),
    ...color(where, "color", options.color),
  }
}

function connection(type) {
  return (id, options) => {
    const own = ["sourcePosition", "targetPosition", "width", "color"]
    const {where, common} = layer(type, type, id, options, own, ["sourcePosition", "targetPosition"])
    return {
      ...common,
      ...rename(options, {
        sourcePosition: "source_position",
        targetPosition: "target_position",
        width: "width",
      }),
      ...color(where, "color", options.color),
    }
  }
}

export const line = connection("line")
export const arc = connection("arc")

// Panels

const BINDINGS = {
  value: "value_field",
  numerator: "numerator_field",
  denominator: "denominator_field",
  labelField: "label_field",
  time: "time_field",
  status: "status_field",
  row: "row_field",
  column: "column_field",
  aggregate: "aggregate",
}

const DISPLAY = {label: "label", unit: "unit", caption: "caption"}

const SOURCE_OPTIONS = ["frame", "where", "query"]
const MAX_SECTION_LENGTH = 40
const MAX_KPI_ITEMS = 12
const MAX_SERIES = 6
const THRESHOLD_DIRECTIONS = ["lower_is_better", "higher_is_better"]

function sectionOption(where, value) {
  if (value === undefined) return {}
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${where}: option "section" must be a non-empty string`)
  }
  if (value.length > MAX_SECTION_LENGTH) {
    throw new TypeError(`${where}: option "section" must be at most ${MAX_SECTION_LENGTH} characters`)
  }
  return {section: value}
}

function dataSource(where, options) {
  for (const name of ["frame", "query"]) {
    const value = options[name]
    if (value !== undefined && (typeof value !== "string" || value === "")) {
      throw new TypeError(`${where}: option "${name}" must be a non-empty string`)
    }
  }
  if ((options.frame === undefined) === (options.query === undefined)) {
    throw new TypeError(`${where}: needs exactly one of the options "frame" and "query"`)
  }
  if (options.where !== undefined && options.frame === undefined) {
    throw new TypeError(`${where}: option "where" needs "frame"; write the filter into "query" instead`)
  }
  return rename(options, {frame: "frame", where: "where", query: "srql_query"})
}

function threshold(where, item, index) {
  const itemWhere = `${where}: thresholds[${index}]`
  checkOptions(itemWhere, item, ["value", "tone", "label"], ["value", "tone"])
  if (typeof item.value !== "number" || !Number.isFinite(item.value)) {
    throw new TypeError(`${itemWhere}: option "value" must be a finite number`)
  }
  if (item.label !== undefined && (typeof item.label !== "string" || item.label === "")) {
    throw new TypeError(`${itemWhere}: option "label" must be a non-empty string`)
  }
  return rename(item, {value: "value", tone: "tone", label: "label"})
}

function checkThresholdBand(where, band) {
  checkOptions(where, band, ["direction", "warning", "critical"], ["warning", "critical"])
  for (const name of ["warning", "critical"]) {
    if (typeof band[name] !== "number" || !Number.isFinite(band[name])) {
      throw new TypeError(`${where}: option "${name}" must be a finite number`)
    }
  }
  if (band.direction !== undefined && !THRESHOLD_DIRECTIONS.includes(band.direction)) {
    throw new TypeError(
      `${where}: option "direction" must be one of ${THRESHOLD_DIRECTIONS.join(", ")}`,
    )
  }
  return rename(band, {direction: "direction", warning: "warning", critical: "critical"})
}

export function thresholdBand(options) {
  return checkThresholdBand("thresholdBand", options)
}

function thresholdsOption(where, value, allowBand = false) {
  if (Array.isArray(value)) return value.map((item, index) => threshold(where, item, index))
  if (allowBand && isObject(value)) return checkThresholdBand(`${where}: thresholds`, value)
  const expected = allowBand ? "an array or a threshold band object" : "an array"
  throw new TypeError(`${where}: option "thresholds" must be ${expected}`)
}

function tableColumn(where, column) {
  if (typeof column === "string" && column !== "") return {field: column}
  checkOptions(`${where}: columns`, column, ["field", "label", "path", "unit", "thresholds"], ["field"])
  if (typeof column.field !== "string" || column.field === "") {
    throw new TypeError(`${where}: columns: option "field" must be a non-empty string`)
  }
  const stored = rename(column, {field: "field", label: "label", path: "path", unit: "unit"})
  if (column.thresholds !== undefined) {
    stored.thresholds = thresholdsOption(`${where}: columns`, column.thresholds, true)
  }
  return stored
}

function seriesEntry(where, entry, index) {
  if (typeof entry === "string" && entry !== "") return {field: entry}
  const entryWhere = `${where}: series[${index}]`
  checkOptions(entryWhere, entry, ["field", "label"], ["field"])
  if (typeof entry.field !== "string" || entry.field === "") {
    throw new TypeError(`${entryWhere}: option "field" must be a non-empty string`)
  }
  return rename(entry, {field: "field", label: "label"})
}

function kpiItem(where, item, index) {
  if (typeof item === "string" && item !== "") return {field: item}
  const itemWhere = `${where}: items[${index}]`
  checkOptions(itemWhere, item, ["field", "label", "unit", "aggregate", "caption", "thresholds"], ["field"])
  if (typeof item.field !== "string" || item.field === "") {
    throw new TypeError(`${itemWhere}: option "field" must be a non-empty string`)
  }
  const stored = rename(item, {
    field: "field",
    label: "label",
    unit: "unit",
    aggregate: "aggregate",
    caption: "caption",
  })
  if (item.thresholds !== undefined) {
    stored.thresholds = thresholdsOption(itemWhere, item.thresholds, true)
  }
  return stored
}

function panel(helper, visualType, own, {allowBandThresholds = false} = {}) {
  return (title, options) => {
    checkName(helper, "title", title)
    const where = `${helper}("${title}")`
    checkOptions(where, options, [...SOURCE_OPTIONS, ...own, "caption", "section"])

    const binding = rename(options, BINDINGS)
    if (options.series !== undefined) {
      if (options.value !== undefined) {
        throw new TypeError(`${where}: cannot combine options "series" and "value"`)
      }
      checkList(where, "series", options.series)
      if (options.series.length > MAX_SERIES) {
        throw new TypeError(`${where}: option "series" must have at most ${MAX_SERIES} entries`)
      }
      binding.series_fields = options.series.map((entry, index) => seriesEntry(where, entry, index))
    }
    const display = rename(options, DISPLAY)
    if (options.columns !== undefined) {
      checkList(where, "columns", options.columns)
      display.table_columns = options.columns.map((column) => tableColumn(where, column))
    }
    if (options.thresholds !== undefined) {
      display.thresholds = thresholdsOption(where, options.thresholds, allowBandThresholds)
    }
    return {
      title,
      visual_type: visualType,
      ...dataSource(where, options),
      ...sectionOption(where, options.section),
      ...sheet(where, options.sheet),
      ...(Object.keys(binding).length > 0 && {data_binding: binding}),
      ...(Object.keys(display).length > 0 && {display_config: display}),
    }
  }
}

const STAT = ["value", "aggregate", "label", "unit", "thresholds"]
const RATIO = ["value", "numerator", "denominator", "labelField", "label", "unit", "thresholds"]
const SERIES = ["time", "value", "series", "unit", "thresholds"]
const CATEGORY = ["labelField", "value", "unit", "thresholds"]

export const stat = panel("stat", "stat", STAT, {allowBandThresholds: true})
export const count = panel("count", "count", STAT, {allowBandThresholds: true})
export const gauge = panel("gauge", "gauge", RATIO)
export const availability = panel("availability", "availability", RATIO)
export const lineChart = panel("lineChart", "line", SERIES)
export const areaChart = panel("areaChart", "area", SERIES)
export const barChart = panel("barChart", "bar", CATEGORY, {allowBandThresholds: true})
export const categoryChart = panel("categoryChart", "category", CATEGORY, {allowBandThresholds: true})
export const statusList = panel("statusList", "status_list", ["labelField", "status", "value"])
export const pivot = panel("pivot", "pivot", ["row", "column", "value", "aggregate"])
export const table = panel("table", "table", ["columns", "sheet"])

export function kpiGrid(title, options) {
  checkName("kpiGrid", "title", title)
  const where = `kpiGrid("${title}")`
  checkOptions(where, options, [...SOURCE_OPTIONS, "items", "caption", "section"], ["items"])
  checkList(where, "items", options.items)
  if (options.items.length > MAX_KPI_ITEMS) {
    throw new TypeError(`${where}: option "items" must have at most ${MAX_KPI_ITEMS} items`)
  }
  const display = {
    ...rename(options, {caption: "caption"}),
    kpi_items: options.items.map((item, index) => kpiItem(where, item, index)),
  }
  return {
    title,
    visual_type: "kpi_grid",
    ...dataSource(where, options),
    ...sectionOption(where, options.section),
    display_config: display,
  }
}

export function map(title, options) {
  checkName("map", "title", title)
  const where = `map("${title}")`
  checkOptions(where, options, ["layers", "fit", "view", "section"], ["layers"])
  checkList(where, "layers", options.layers)
  if (options.view !== undefined) {
    const view = ["longitude", "latitude", "zoom"]
    checkOptions(`${where}: view`, options.view, view, view)
  }
  return {
    title,
    visual_type: "map",
    ...sectionOption(where, options.section),
    ...rename(options, {layers: "layers", fit: "fit", view: "view"}),
  }
}

// The view

// JSON drops functions and undefined without a word, so an accessor copied from
// a deck.gl layer would become a layer without that setting.
function checkData(value, path) {
  if (typeof value === "function" || value === undefined || (typeof value === "number" && !Number.isFinite(value))) {
    const found = typeof value === "function" ? "a function" : String(value)
    throw new TypeError(`defineMobileView: ${path} is ${found}; a mobile view can only hold JSON data`)
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => checkData(entry, `${path}[${index}]`))
  } else if (isObject(value)) {
    for (const [key, entry] of Object.entries(value)) checkData(entry, path ? `${path}.${key}` : key)
  }
}

export function defineMobileView(options) {
  const where = "defineMobileView"
  checkOptions(where, options, ["variables", "defaultTimeRange", "panels"], ["panels"])
  checkList(where, "panels", options.panels)
  let variables
  if (options.variables !== undefined) {
    if (!isObject(options.variables)) throw new TypeError(`${where}: option "variables" must be an object`)
    variables = {}
    for (const [name, variable] of Object.entries(options.variables)) {
      const names = ["label", "type", "options", "default"]
      checkOptions(`${where}: variables.${name}`, variable, names)
      variables[name] = rename(variable, Object.fromEntries(names.map((key) => [key, key])))
    }
  }
  const view = {
    version: 1,
    ...rename({...options, variables}, {
      variables: "variables",
      defaultTimeRange: "default_time_range",
      panels: "panels",
    }),
  }
  checkData(view, "")
  return view
}
