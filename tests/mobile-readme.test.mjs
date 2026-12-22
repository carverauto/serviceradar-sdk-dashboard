import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import test from "node:test"

// Runs the map example of the README through the published entry point, so the
// example keeps working for an author who copies it.
test("the README's mobile view builds and only names frames and fields its config declares", async () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8")
  const section = readme.slice(readme.indexOf("## Mobile Views"))
  const [config, view] = [...section.matchAll(/```js\n([\s\S]*?)```/g)].map((match) => match[1])

  // A data: module cannot resolve package names.
  const run = async (source) => {
    const linked = source.replace(/"(@carverauto\/[^"]+)"/g, (_, name) => JSON.stringify(import.meta.resolve(name)))
    return (await import(`data:text/javascript,${encodeURIComponent(linked)}`)).default
  }
  const {manifest, mobile} = await run(config)
  assert.equal(mobile, "src/mobile-view.mjs")
  const {panels, variables} = await run(view)

  const frames = new Map(manifest.data_frames.map((frame) => [frame.id, frame]))
  const layers = panels.flatMap((panel) => panel.layers ?? [])
  assert.ok(layers.length > 0)

  for (const part of [...panels.filter((panel) => !panel.layers), ...layers]) {
    const frame = frames.get(part.frame)
    assert.ok(frame, `frame ${part.frame} is declared`)
    const named = [
      part.data_binding?.value_field,
      ...(part.display_config?.table_columns ?? []).map((column) => column.field),
      ...(part.position ?? []),
      part.text_field,
      part.fill_color_field,
      part.radius_field,
      ...(part.cluster?.aggregate_fields ?? []),
      part.sheet?.title_field,
      ...(part.sheet?.fields ?? []),
      part.sheet?.link?.field,
    ].filter((field) => field !== undefined)
    for (const field of named) assert.ok(frame.fields.includes(field), `${frame.id} declares ${field}`)
    for (const value of Object.values(part.where ?? {})) assert.ok(value.slice(1) in variables, `${value} is a variable`)
  }
  for (const layer of layers) assert.ok(frames.get(layer.frame).limit <= 20_000, `${layer.frame} declares a limit`)
})
