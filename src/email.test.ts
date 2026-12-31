import assert from "node:assert/strict"
import { test } from "node:test"
import { emailMatch } from "./email.ts"

const settings = { username: "user", apiToken: "token", from: "marmot@example.com", to: "me@example.com" }
const offer = {
    title: "Canyon Grail",
    description: "Size L",
    price: "900.-",
    place: "1003 Lausanne",
    url: "https://www.tutti.ch/fr/vi/1",
    images: [],
}

test("a match is emailed", async (t) => {
    const send = t.mock.method(globalThis, "fetch", async (_url: unknown, _init?: RequestInit) => new Response("{}"))
    await emailMatch(settings, "Bike", offer, "Right size.")

    const [url, init] = send.mock.calls[0]!.arguments
    assert.equal(url, "https://api.cloudmailin.com/api/v0.1/user/messages")
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer token")
    assert.deepEqual(JSON.parse(String(init?.body)), {
        from: "marmot@example.com",
        to: "me@example.com",
        subject: "Bike: Canyon Grail, 900.-",
        plain: "Canyon Grail\n900.-, 1003 Lausanne\n\nRight size.\n\nhttps://www.tutti.ch/fr/vi/1\n",
    })
})

test("a refused email is an error", async (t) => {
    t.mock.method(globalThis, "fetch", async () => new Response("bad token", { status: 401 }))
    await assert.rejects(emailMatch(settings, "Bike", offer, "Right size."), /401 bad token/)
})
