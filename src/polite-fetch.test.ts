import assert from "node:assert/strict"
import { test } from "node:test"
import { createPoliteFetch } from "./polite-fetch.ts"

test("requests are spaced out, and tried again when the site limits the rate", async () => {
    const statuses = [200, 429, 200]
    const startsMs: number[] = []
    const send = async () => {
        startsMs.push(performance.now())
        return new Response("", { status: statuses[startsMs.length - 1] })
    }

    const politeFetch = createPoliteFetch("tutti", { pauseMs: 100, blockedPauseMs: 300, send })
    await politeFetch("https://api.example/1")
    assert.equal((await politeFetch("https://api.example/2")).status, 200)

    const [first, blocked, retried] = startsMs as [number, number, number]
    assert.equal(startsMs.length, 3)
    // Timers may fire a little early.
    assert.ok(blocked - first >= 80, `paused ${blocked - first} ms`)
    assert.ok(retried - blocked >= 280, `waited ${retried - blocked} ms`)
})
