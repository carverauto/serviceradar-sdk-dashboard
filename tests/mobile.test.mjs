import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import test from "node:test"

import * as mobile from "../src/mobile.js"

const {
  alert,
  arc,
  areaChart,
  availability,
  barChart,
  byNumber,
  byValue,
  categoryChart,
  dashboard,
  defineMobileView,
  device,
  gauge,
  line,
  lineChart,
  map,
  pivot,
  scatter,
  stat,
  statusList,
  table,
  text,
} = mobile

// Copies of the examples the ServiceRadar server and the CLI schema are tested
// against (contracts/dashboard/mobile-view/valid in carverauto/serviceradar).
function example(name) {
  const file = new URL(`./fixtures/mobile-view/${name}.json`, import.meta.url)
  return JSON.parse(readFileSync(file, "utf8")).manifest.mobile_view
}

const position = ["longitude", "latitude"]

test("a stat and a clustered map equal the shared example", () => {
  const view = defineMobileView({
    variables: {region: {label: "Region", type: "string", options: ["east", "west"]}},
    defaultTimeRange: "last_24h",
    panels: [
      stat("Sites down", {frame: "site_totals", value: "down_count"}),
      map("Sites", {
        layers: [
          scatter("sites", {
            frame: "sites",
            where: {region: "$region"},
            position,
            color: byValue("status", {up: "ok", down: "critical"}),
            radius: byNumber("ap_count", {min: 5, max: 24}),
            cluster: {disableAtZoom: 7, sum: ["ap_count", "down_count"]},
            sheet: {title: "name", fields: ["ap_count", "down_count"], link: device("device_uid")},
          }),
        ],
      }),
    ],
  })
  assert.deepEqual(view, example("totals-and-clustered-map"))
})

test("all layer types with their own options equal the shared example", () => {
  const ends = {sourcePosition: ["a_longitude", "a_latitude"], targetPosition: ["b_longitude", "b_latitude"]}
  const sites = map("Sites", {
    fit: false,
    view: {longitude: -87.9, latitude: 41.98, zoom: 4.5},
    layers: [
      scatter("sites", {
        frame: "sites",
        position,
        minZoom: 0,
        maxZoom: 22,
        color: {light: "#1b7f3b", dark: "#5ED68A"},
        radius: byNumber("ap_count", {min: 4, max: 30, scale: 0.5, sqrt: false}),
        cluster: {radiusPixels: 60, disableAtZoom: 9, color: "brand"},
      }),
      text("names", {frame: "sites", position, text: "name", size: 14, minZoom: 8.5, color: "ink"}),
      line("links", {
        frame: "links",
        ...ends,
        width: 3,
        color: byValue("state", {up: "ok", down: {light: "#b00020", dark: "#FF8A80"}}, "muted"),
        sheet: {title: "link_id", link: alert("alert_id")},
      }),
      arc("arcs", {
        frame: "links",
        ...ends,
        width: 1.5,
        color: "warning",
        sheet: {title: "link_id", fields: [], link: dashboard("dashboard_slug")},
      }),
    ],
  })
  // Phones ignore the layout, so there is no option for it.
  const view = defineMobileView({panels: [{...sites, layout: {x: 0, y: 0, w: 12, h: 8}}]})
  assert.deepEqual(view, example("every-layer-type"))
})

test("options that are not set stay out of the stored view", () => {
  const view = defineMobileView({
    variables: undefined,
    panels: [map("Sites", {layers: [scatter("sites", {frame: "sites", position, color: undefined, sheet: undefined})]})],
  })
  assert.deepEqual(view, example("minimal-map"))
})

test("filters with constants and variables equal the shared example", () => {
  const site = (frame, field) => (where) =>
    scatter("sites", {frame, position: field, color: "ok", radius: 8, where})
  const view = defineMobileView({
    variables: {
      region: {label: "Region", type: "string", options: ["east", "west"]},
      theme: {label: "Theme", type: "string", default: "day"},
    },
    panels: [
      stat("Sites down", {
        frame: "site_totals",
        value: "down_count",
        where: {region: "$region", ap_count: 3, "wifi.enabled": true, status: "up"},
      }),
      stat("Sites up", {frame: "site_totals", value: "down_count", where: {}}),
      map("Sites", {layers: [site("all_sites", ["lng", "lat"])({country: "XX"})]}),
      map("One vendor", {layers: [site("sites", position)({vendor: "Example"})]}),
    ],
  })
  assert.deepEqual(view, example("filters-and-undeclared-fields"))
})

test("panels of an exported dashboard can be used as they are", () => {
  const {panels} = example("exported-authored-dashboard")
  assert.deepEqual(defineMobileView({panels}).panels, panels)
})

// The keys are the ones the server's panel renderers read, so a wrong one would
// show the first field that fits instead of failing.
test("data panels write the bindings and display settings the server reads", () => {
  const stored = (panel) => [panel.visual_type, panel.data_binding, panel.display_config]

  assert.deepEqual(stored(mobile.count("Open", {frame: "alerts", aggregate: "count", label: "open", unit: "alerts"})), [
    "count",
    {aggregate: "count"},
    {label: "open", unit: "alerts"},
  ])
  assert.deepEqual(
    stored(availability("Devices", {frame: "totals", numerator: "available", denominator: "total"})),
    ["availability", {numerator_field: "available", denominator_field: "total"}, undefined],
  )
  const thresholds = [{value: 90, tone: "warning"}]
  assert.deepEqual(stored(gauge("Devices", {frame: "totals", value: "count", labelField: "is_available", thresholds})), [
    "gauge",
    {value_field: "count", label_field: "is_available"},
    {thresholds},
  ])
  for (const [helper, type] of [[lineChart, "line"], [areaChart, "area"]]) {
    assert.deepEqual(stored(helper("Traffic", {frame: "traffic", time: "timestamp", value: "value", unit: "bytes"})), [
      type,
      {time_field: "timestamp", value_field: "value"},
      {unit: "bytes"},
    ])
  }
  for (const [helper, type] of [[barChart, "bar"], [categoryChart, "category"]]) {
    assert.deepEqual(stored(helper("Types", {frame: "types", labelField: "type", value: "total", caption: "All"})), [
      type,
      {label_field: "type", value_field: "total"},
      {caption: "All"},
    ])
  }
  assert.deepEqual(stored(statusList("Services", {frame: "s", labelField: "name", status: "state", value: "note"})), [
    "status_list",
    {label_field: "name", status_field: "state", value_field: "note"},
    undefined,
  ])
  assert.deepEqual(stored(pivot("Checks", {frame: "c", row: "check", column: "verdict", value: "n", aggregate: "sum"})), [
    "pivot",
    {row_field: "check", column_field: "verdict", value_field: "n", aggregate: "sum"},
    undefined,
  ])
  assert.deepEqual(stored(table("Hosts", {frame: "h", columns: ["hostname", {field: "tags", path: "site", label: "Site"}]})), [
    "table",
    undefined,
    {table_columns: [{field: "hostname"}, {field: "tags", path: "site", label: "Site"}]},
  ])
})

test("a panel's own query is stored as srql_query", () => {
  const query = "in:devices stats:count() as total by type"
  assert.deepEqual(table("Types", {query}), {title: "Types", visual_type: "table", srql_query: query})
})

function throwsTypeError(run, ...parts) {
  assert.throws(run, (error) => {
    assert.ok(error instanceof TypeError, `${error}`)
    for (const part of parts) assert.ok(error.message.includes(part), `"${error.message}" names ${part}`)
    return true
  })
}

const layerOptions = {frame: "sites", position}

test("unknown options throw and name the helper and the option", () => {
  const cases = [
    [() => defineMobileView({panels: [], title: "Sites"}), "defineMobileView", '"title"'],
    [
      () => defineMobileView({panels: [table("Hosts", {frame: "h"})], variables: {region: {lable: "Region"}}}),
      "variables.region",
      '"lable"',
    ],
    [() => stat("Down", {frame: "totals", valueField: "down"}), 'stat("Down")', '"valueField"'],
    [() => table("Hosts", {frame: "h", columns: [{field: "ip", title: "IP"}]}), "columns", '"title"'],
    [() => map("Sites", {layers: [scatter("s", layerOptions)], frame: "sites"}), 'map("Sites")', '"frame"'],
    [() => map("Sites", {layers: [scatter("s", layerOptions)], view: {lat: 1}}), "view", '"lat"'],
    [() => scatter("s", {...layerOptions, getFillColor: "ok"}), 'scatter("s")', '"getFillColor"'],
    [() => scatter("s", {...layerOptions, cluster: {radius: 40}}), "cluster", '"radius"'],
    [() => scatter("s", {...layerOptions, sheet: {title: "name", footer: "x"}}), "sheet", '"footer"'],
    [() => scatter("s", {...layerOptions, color: {light: "#000000", dark: "#ffffff", dim: "#777777"}}), '"dim"'],
    [() => byNumber("ap_count", {maximum: 3}), "byNumber", '"maximum"'],
  ]
  for (const [run, ...parts] of cases) throwsTypeError(run, ...parts)
})

test("missing options throw and name the helper and the option", () => {
  const cases = [
    [() => defineMobileView({}), "defineMobileView", '"panels"'],
    [() => defineMobileView({panels: []}), '"panels"'],
    [() => stat({frame: "totals"}), "stat", "title"],
    [() => stat("Down", {value: "down"}), 'stat("Down")', '"frame"', '"query"'],
    [() => map("Sites", {layers: []}), '"layers"'],
    [() => map("Sites", {layers: [scatter("s", layerOptions)], fit: false, view: {longitude: 0, latitude: 0}}), '"zoom"'],
    [() => scatter("s", {position}), 'scatter("s")', '"frame"'],
    [() => scatter("s", {frame: "sites"}), '"position"'],
    [() => scatter("s", {...layerOptions, sheet: {fields: ["name"]}}), "sheet", '"title"'],
    [() => scatter("s", {...layerOptions, color: {light: "#000000"}}), '"dark"'],
    [() => text("t", layerOptions), 'text("t")', '"text"'],
    [() => line("l", {frame: "links", sourcePosition: position}), '"targetPosition"'],
    [() => byValue("status"), "byValue", "map"],
    [() => device(), "device", "field"],
  ]
  for (const [run, ...parts] of cases) throwsTypeError(run, ...parts)
})

test("a panel cannot combine a query with a frame or a frame's filter", () => {
  throwsTypeError(() => stat("Down", {frame: "totals", query: "in:devices"}), '"frame"', '"query"')
  throwsTypeError(() => stat("Down", {query: "in:devices", where: {region: "$region"}}), '"where"')
})

test("a colour rule and a size rule cannot be swapped or replaced by code", () => {
  throwsTypeError(() => scatter("s", {...layerOptions, color: byNumber("ap_count")}), '"color"')
  throwsTypeError(() => scatter("s", {...layerOptions, radius: byValue("status", {up: "ok"})}), '"radius"')
  throwsTypeError(() => scatter("s", {...layerOptions, color: (site) => site.color}), '"color"')
  throwsTypeError(
    () => scatter("s", {...layerOptions, cluster: {color: byValue("status", {up: "ok"})}}),
    "cluster",
    '"color"',
  )
})

test("hand-written colour and size rules are checked like byValue and byNumber", () => {
  const scatterWith = (options) => () => scatter("s", {...layerOptions, ...options})
  const cases = [
    [scatterWith({color: {by: "value", field: "status", map: {up: "ok"}, defaultColor: "muted"}}), 'scatter("s"): color', '"defaultColor"'],
    [scatterWith({color: {by: "value", map: {up: "ok"}}}), 'scatter("s"): color', '"field"'],
    [scatterWith({color: {by: "value", field: "", map: {up: "ok"}}}), 'scatter("s"): color', '"field"'],
    [scatterWith({color: {by: "value", field: "status"}}), 'scatter("s"): color', '"map"'],
    [scatterWith({color: {by: "value", field: "status", map: {}}}), 'scatter("s"): color', '"map"'],
    [scatterWith({color: {by: "value", field: "status", map: ["ok"]}}), 'scatter("s"): color', '"map"'],
    [() => text("t", {...layerOptions, text: "name", color: {by: "value", field: "status", map: "ok"}}), 'text("t"): color', '"map"'],
    [() => line("l", {frame: "links", sourcePosition: position, targetPosition: position, color: {by: "value", field: "s"}}), 'line("l"): color', '"map"'],
    [scatterWith({radius: {by: "number", field: "ap_count", maximum: 24}}), 'scatter("s"): radius', '"maximum"'],
    [scatterWith({radius: {by: "number"}}), 'scatter("s"): radius', '"field"'],
    [scatterWith({radius: {by: "number", field: ""}}), 'scatter("s"): radius', '"field"'],
    [() => byValue("", {up: "ok"}), "byValue", '"field"'],
    [() => byNumber(""), "byNumber", '"field"'],
  ]
  for (const [run, ...parts] of cases) throwsTypeError(run, ...parts)

  const written = scatter("s", {
    ...layerOptions,
    color: {by: "value", field: "status", map: {up: "ok"}, default: "muted"},
    radius: {by: "number", field: "ap_count", min: 4, max: 30},
  })
  assert.equal(written.fill_color_field, "status")
  assert.deepEqual(written.fill_color_map, {up: "ok"})
  assert.equal(written.default_fill_color, "muted")
  assert.equal(written.radius_field, "ap_count")
  assert.equal(written.radius_min, 4)
  assert.equal(written.radius_max, 30)
  assert.deepEqual(
    written,
    scatter("s", {...layerOptions, color: byValue("status", {up: "ok"}, "muted"), radius: byNumber("ap_count", {min: 4, max: 30})}),
  )
})

test("code and values JSON cannot hold are refused with their path", () => {
  const view = (layer) => () => defineMobileView({panels: [map("Sites", {layers: [scatter("s", layer)]})]})
  throwsTypeError(view({frame: "sites", position: (site) => site.position}), "panels[0].layers[0].position", "function")
  throwsTypeError(view({...layerOptions, where: {region: undefined}}), "panels[0].layers[0].where.region")
  throwsTypeError(view({...layerOptions, radius: Number.NaN}), "panels[0].layers[0].radius", "NaN")
})

test("optional settings written as undefined in columns and variables stay out of the stored view", () => {
  const cases = [
    [
      table("Hosts", {frame: "h", columns: [{field: "hostname", label: undefined, path: undefined}]}),
      {title: "Hosts", visual_type: "table", frame: "h", display_config: {table_columns: [{field: "hostname"}]}},
    ],
  ]
  for (const [panel, expected] of cases) assert.deepEqual(defineMobileView({panels: [panel]}).panels[0], expected)

  const variables = {region: {label: "Region", type: undefined, options: undefined, default: undefined}}
  const view = defineMobileView({variables, panels: [table("Hosts", {frame: "h"})]})
  assert.deepEqual(view.variables, {region: {label: "Region"}})
  assert.deepEqual(variables.region, {label: "Region", type: undefined, options: undefined, default: undefined})
})

test("empty, null or misshapen settings throw instead of being stored", () => {
  const cases = [
    [() => stat("Down", {frame: ""}), 'stat("Down")', '"frame"'],
    [() => stat("Down", {frame: null}), 'stat("Down")', '"frame"'],
    [() => stat("Down", {query: ""}), 'stat("Down")', '"query"'],
    [() => stat("Down", {query: null}), 'stat("Down")', '"query"'],
    [() => table("Hosts", {frame: "h", columns: [""]}), 'table("Hosts")', "columns"],
    [() => scatter("s", {...layerOptions, color: ""}), 'scatter("s")', '"color"'],
    [() => gauge("CPU", {frame: "cpu", value: "pct", thresholds: {value: 90, tone: "error"}}), '"thresholds"'],
    [() => gauge("CPU", {frame: "cpu", value: "pct", thresholds: [{value: 90, color: "error"}]}), "thresholds[0]", '"color"'],
    [() => gauge("CPU", {frame: "cpu", value: "pct", thresholds: [{value: 90}]}), "thresholds[0]", '"tone"'],
    [() => availability("Up", {frame: "a", value: "v", thresholds: [{tone: "error"}]}), "thresholds[0]", '"value"'],
    [() => scatter("s", {...layerOptions, sheet: {title: "name", link: {type: "device"}}}), "sheet link", '"field"'],
    [() => scatter("s", {...layerOptions, sheet: {title: "name", link: {type: "device", field: "id", id: "x"}}}), "sheet link", '"id"'],
  ]
  for (const [run, ...parts] of cases) throwsTypeError(run, ...parts)
})

test("a threshold at 0 and an explicitly undefined source option are accepted", () => {
  const panel = gauge("CPU", {frame: "cpu", query: undefined, value: "pct", thresholds: [{value: 0, tone: "success"}]})
  assert.deepEqual(panel, {
    title: "CPU",
    visual_type: "gauge",
    frame: "cpu",
    data_binding: {value_field: "pct"},
    display_config: {thresholds: [{value: 0, tone: "success"}]},
  })
})
