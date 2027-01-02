import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { loadConfig } from "./config.ts"

test("the example config is valid", async () => {
    const config = await loadConfig("data/alerts.example.yaml")
    assert.equal(config.home, "1003")
    assert.equal(config.alerts[0]?.price?.max, 1500)
    assert.deepEqual(config.alerts[0]?.categories, { tutti: "bicycles", anibis: "bicycles", ricardo: "82249" })
})

test("a config mistake is an error", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "marmot-"))
    t.after(() => rm(dir, { recursive: true }))
    const path = join(dir, "alerts.yaml")

    const mistakes = {
        "unknown filter": "{home: 1003, alerts: [{name: a, query: b, wish: c, price: {maxi: 3}}]}",
        "unknown delivery": "{home: 1003, alerts: [{name: a, query: b, wish: c, delivery: drone}]}",
        "unknown site": "{home: 1003, alerts: [{name: a, query: b, wish: c, categories: {tuti: d}}]}",
        "no home": "{alerts: [{name: a, query: b, wish: c}]}",
        "same name twice": "{home: 1003, alerts: [{name: a, query: b, wish: c}, {name: a, query: d, wish: e}]}",
    }
    for (const [mistake, content] of Object.entries(mistakes)) {
        await writeFile(path, content)
        await assert.rejects(loadConfig(path), { name: "ZodError" }, mistake)
    }
})
