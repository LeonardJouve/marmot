import assert from "node:assert/strict"
import { test } from "node:test"
import { postMatch } from "./discord.ts"

const webhookUrl = "https://discord.com/api/webhooks/42/token"
const offer = {
    site: "tutti" as const,
    title: "Canyon Grail",
    description: "Size L",
    price: "900.-",
    place: "1003 Lausanne",
    url: "https://www.tutti.ch/fr/vi/1",
    images: ["https://img.example/1.jpg", "https://img.example/2.jpg"],
}

test("a match is posted with its first photo", async (t) => {
    const send = t.mock.method(globalThis, "fetch", async (_url: unknown, _init?: RequestInit) => new Response(null, { status: 204 }))
    await postMatch(webhookUrl, "Bike", offer, "Right size.")

    const [url, init] = send.mock.calls[0]!.arguments
    assert.equal(url, webhookUrl)
    const embed = {
        author: { name: "Bike · tutti.ch" },
        title: "Canyon Grail",
        url: "https://www.tutti.ch/fr/vi/1",
        description: "900.-, 1003 Lausanne\n\nRight size.",
    }
    assert.deepEqual(JSON.parse(String(init?.body)), {
        embeds: [{ ...embed, image: { url: "https://img.example/1.jpg" } }],
    })

    await postMatch(webhookUrl, "Bike", { ...offer, images: [] }, "Right size.")
    assert.deepEqual(JSON.parse(String(send.mock.calls[1]!.arguments[1]?.body)), { embeds: [embed] })
})

test("a refused message is an error", async (t) => {
    t.mock.method(globalThis, "fetch", async () => new Response("unknown webhook", { status: 404 }))
    await assert.rejects(postMatch(webhookUrl, "Bike", offer, "Right size."), /404 unknown webhook/)
})
