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

function tableColumn(where, column) {
  if (typeof column === "string" && column !== "") return {field: column}
  checkOptions(`${where}: columns`, column, ["field", "label", "path"], ["field"])
  return rename(column, {field: "field", label: "label", path: "path"})
}

function threshold(where, item, index) {
  checkOptions(`${where}: thresholds[${index}]`, item, ["value", "tone"], ["value", "tone"])
  return {value: item.value, tone: item.tone}
}

function panel(helper, visualType, own) {
  return (title, options) => {
    checkName(helper, "title", title)
    const where = `${helper}("${title}")`
    checkOptions(where, options, [...SOURCE_OPTIONS, ...own, "caption"])

    const binding = rename(options, BINDINGS)
    const display = rename(options, DISPLAY)
    if (options.columns !== undefined) {
      checkList(where, "columns", options.columns)
      display.table_columns = options.columns.map((column) => tableColumn(where, column))
    }
    if (options.thresholds !== undefined) {
      if (!Array.isArray(options.thresholds)) {
        throw new TypeError(`${where}: option "thresholds" must be an array`)
      }
      display.thresholds = options.thresholds.map((item, index) => threshold(where, item, index))
    }
    return {
      title,
      visual_type: visualType,
      ...dataSource(where, options),
      ...(Object.keys(binding).length > 0 && {data_binding: binding}),
      ...(Object.keys(display).length > 0 && {display_config: display}),
    }
  }
}

const RATIO = ["value", "numerator", "denominator", "labelField", "label", "unit", "thresholds"]

export const stat = panel("stat", "stat", ["value", "aggregate", "label", "unit"])
export const count = panel("count", "count", ["value", "aggregate", "label", "unit"])
export const gauge = panel("gauge", "gauge", RATIO)
export const availability = panel("availability", "availability", RATIO)
export const lineChart = panel("lineChart", "line", ["time", "value", "unit"])
export const areaChart = panel("areaChart", "area", ["time", "value", "unit"])
export const barChart = panel("barChart", "bar", ["labelField", "value", "unit"])
export const categoryChart = panel("categoryChart", "category", ["labelField", "value", "unit"])
export const statusList = panel("statusList", "status_list", ["labelField", "status", "value"])
export const pivot = panel("pivot", "pivot", ["row", "column", "value", "aggregate"])
export const table = panel("table", "table", ["columns"])

export function map(title, options) {
  checkName("map", "title", title)
  const where = `map("${title}")`
  checkOptions(where, options, ["layers", "fit", "view"], ["layers"])
  checkList(where, "layers", options.layers)
  if (options.view !== undefined) {
    const view = ["longitude", "latitude", "zoom"]
    checkOptions(`${where}: view`, options.view, view, view)
  }
  return {title, visual_type: "map", ...rename(options, {layers: "layers", fit: "fit", view: "view"})}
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
