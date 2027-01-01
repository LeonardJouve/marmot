import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type TestContext, test } from "node:test"
import type { Alert } from "./config.ts"
import { scanAlert } from "./scan.ts"
import type { Period } from "./listings.ts"

const MINUTE_MS = 60 * 1000
const START_MS = Date.parse("2026-12-30T12:00:00Z")
const alert: Alert = { name: "Bike", query: "gravel", wish: "a gravel bike" }

/** Returns a scan that finds the given listings, and says which period it searched and what it handled. */
async function setUp(t: TestContext) {
    const dir = await mkdtemp(join(tmpdir(), "marmot-"))
    t.after(() => rm(dir, { recursive: true }))
    t.mock.timers.enable({ apis: ["Date"], now: START_MS })

    return async (found: string[], { failing = [] as string[], scanned = alert } = {}) => {
        const handled: string[] = []
        let period: Period | undefined
        const find = async (searched: Period) => {
            period = searched
            return found.map((id) => ({ site: "tutti" as const, id, isNear: true }))
        }
        const handle = async ({ id }: { id: string }) => {
            if (failing.includes(id)) throw new Error("LLM is down")
            handled.push(id)
        }

        await scanAlert(join(dir, "state.json"), scanned, find, handle)
        return { period, handled }
    }
}

test("a scan starts where the previous one stopped", async (t) => {
    const scan = await setUp(t)
    const first = await scan([])
    assert.deepEqual(first.period, { fromMs: 0, untilMs: START_MS - 5 * MINUTE_MS })

    t.mock.timers.setTime(START_MS + 10 * MINUTE_MS)
    const second = await scan([])
    assert.deepEqual(second.period, { fromMs: START_MS - 5 * MINUTE_MS, untilMs: START_MS + 5 * MINUTE_MS })
})

test("a failed listing is handled by the next scan, once", async (t) => {
    const scan = await setUp(t)
    assert.deepEqual((await scan(["a", "b"], { failing: ["a"] })).handled, ["b"])
    assert.deepEqual((await scan(["a", "c"])).handled, ["a", "c"])
    assert.deepEqual((await scan([])).handled, [])
})

test("alerts progress separately", async (t) => {
    const scan = await setUp(t)
    const first = await scan(["a"])
    const other = await scan(["a"], { scanned: { ...alert, name: "Other" } })
    assert.deepEqual(other, first)
})

test("a failed search does not move the scan forward", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "marmot-"))
    t.after(() => rm(dir, { recursive: true }))
    t.mock.timers.enable({ apis: ["Date"], now: START_MS })
    const periods: Period[] = []
    const find = async (period: Period) => {
        periods.push(period)
        throw new Error("the site is down")
    }

    for (const _ of [1, 2]) await assert.rejects(scanAlert(join(dir, "state.json"), alert, find, async () => {}))
    assert.deepEqual(periods[1], periods[0])
})
