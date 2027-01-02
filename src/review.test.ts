import assert from "node:assert/strict"
import { type TestContext, test } from "node:test"
import { reviewOffer } from "./review.ts"

const settings = { baseURL: "https://llm.example/v1", apiKey: "key", model: "some-model" }
const offer = {
    site: "tutti" as const,
    title: "Canyon Grail",
    description: "Size L",
    price: "900.-",
    place: "1003 Lausanne",
    url: "https://www.tutti.ch/fr/vi/1",
    images: ["https://img.example/1.jpg"],
}

function mockReply(t: TestContext, content: string) {
    const completion = { choices: [{ index: 0, message: { role: "assistant", content } }] }
    return t.mock.method(globalThis, "fetch", async (_url: unknown, _init?: RequestInit) => Response.json(completion))
}

test("the wish and the offer are reviewed", async (t) => {
    const llm = mockReply(t, '{"reason":"Right size.","match":true}')
    const verdict = await reviewOffer(settings, "a gravel bike", offer)
    assert.deepEqual(verdict, { reason: "Right size.", match: true })

    const [url, init] = llm.mock.calls[0]!.arguments
    assert.equal(String(url), "https://llm.example/v1/chat/completions")
    for (const part of ["some-model", "a gravel bike", "Canyon Grail", "Size L", "https://img.example/1.jpg", "json_schema"]) {
        assert.ok(String(init?.body).includes(part), `request lacks ${part}`)
    }
})

test("an unusable reply is an error", async (t) => {
    for (const reply of ["Sure! It matches.", "{}", ""]) {
        mockReply(t, reply)
        await assert.rejects(reviewOffer(settings, "a gravel bike", offer), `reply ${reply}`)
        t.mock.restoreAll()
    }
})
