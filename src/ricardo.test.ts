import assert from "node:assert/strict"
import { type TestContext, test } from "node:test"
import { type Article, type RicardoClient, RicardoHttpError } from "@leonardjouve/ricardo-api"
import type { Alert } from "./config.ts"
import {
    checkRicardoCategories,
    fetchRicardoCategories,
    fetchRicardoOffer,
    findOnRicardo,
    formatRicardoCategories,
} from "./ricardo.ts"

const alert: Alert = { name: "Bike", query: "gravel", wish: "a gravel bike" }
const PICKUP = { id: "get_by_buyer", price: 0 }
const PARCEL = { id: "parcel_b_2kg", price: 900 }

const categories = new Map([
    ["sports", { name: "Sport" }],
    ["trains", { name: "Trains" }],
    ["cycling", { name: "Cyclisme", parentId: "sports" }],
    ["bikes", { name: "Vélos", parentId: "cycling" }],
])

function clientFinding(articles: Partial<Article>[]) {
    const builder = {
        limit: () => builder,
        sortingType: () => builder,
        promoOffer: () => builder,
        fetch: async () => ({
            async *paginate() {
                yield* articles
            },
        }),
    }
    return { search: () => builder } as unknown as RicardoClient
}

async function findIds(articles: Partial<Article>[], filters: Partial<Alert> = {}, period = { fromMs: 0, untilMs: 10 }) {
    const published = articles.map((article) => ({ creation_date: new Date(5).toISOString(), ...article }))
    const candidates = await findOnRicardo(clientFinding(published), "1003", categories, { ...alert, ...filters }, period)
    return candidates.map(({ id }) => id)
}

test("a search keeps the period, and finds a repeated listing once", async () => {
    const articles = [20, 19, 19, 10, 9, 15].map((ms) => ({ id: `at ${ms}`, creation_date: new Date(ms).toISOString() }))
    assert.deepEqual(await findIds(articles, {}, { fromMs: 10, untilMs: 20 }), ["at 19", "at 10"])
})

test("a category includes those under it", async () => {
    const articles = ["bikes", "cycling", "sports", "trains", "new"].map((id) => ({ id, category_id: id }))
    assert.deepEqual(await findIds(articles, { categories: { ricardo: "cycling" } }), ["bikes", "cycling"])
    assert.deepEqual(await findIds(articles, { categories: { tutti: "bicycles" } }), articles.map(({ id }) => id))
})

test("the category tree is indented", () => {
    const tree = formatRicardoCategories(categories)
    assert.equal(tree, "sports: Sport\n  cycling: Cyclisme\n    bikes: Vélos\ntrains: Trains")
})

test("an unknown category is refused", async () => {
    const tree = async () => [{ category_id: "1", name: "Sport" }, { category_id: "2", name: "Cyclisme", parent_category_id: "1" }]
    const fetched = await fetchRicardoCategories({ categories: { tree } } as unknown as RicardoClient)
    checkRicardoCategories(fetched, [alert, { ...alert, categories: { ricardo: "2" } }])
    assert.throws(() => checkRicardoCategories(fetched, [{ ...alert, categories: { ricardo: "3" } }]), /Bike: .* 3$/)
})

test("the price to buy has both limits, a bid only the highest", async () => {
    const articles = [
        { id: "buy 299", buynow_price: 29900 },
        { id: "buy 300", buynow_price: 30000 },
        { id: "buy 1501", buynow_price: 150100 },
        { id: "bid 1", bid_price: 100, buynow_price: null },
        { id: "bid 1501", bid_price: 150100, buynow_price: null },
        { id: "bid 1 or buy 2000", bid_price: 100, buynow_price: 200000 },
        { id: "bid 1 or buy 50", bid_price: 100, buynow_price: 5000 },
    ]
    assert.deepEqual(await findIds(articles, { price: { min: 300, max: 1500 } }), ["buy 300", "bid 1", "bid 1 or buy 2000"])
})

/** Answers like swisstopo for Lausanne, Morges and Schaffhausen. */
function mockPlaces(t: TestContext) {
    const places: Record<string, object> = {
        1003: { lat: 46.52, lon: 6.63 },
        1110: { lat: 46.51, lon: 6.5 },
        8200: { lat: 47.72, lon: 8.62 },
    }
    t.mock.method(globalThis, "fetch", async (url: string) => {
        const place = places[new URL(url).searchParams.get("searchText") ?? ""]
        return Response.json({ results: place ? [{ attrs: place }] : [] })
    })
}

test("only deliverable listings are found", async (t) => {
    mockPlaces(t)
    const articles = [
        { id: "near pickup", zip_code: "1110", delivery_options: [PICKUP] },
        { id: "near parcel", zip_code: "1110", delivery_options: [PARCEL] },
        { id: "far pickup", zip_code: "8200", delivery_options: [PICKUP] },
        { id: "far both", zip_code: "8200", delivery_options: [PICKUP, PARCEL] },
        { id: "nowhere pickup", zip_code: "", delivery_options: [PICKUP] },
        { id: "abroad pickup", zip_code: "79761", delivery_options: [PICKUP] },
    ]
    assert.deepEqual(await findIds(articles, { radius: 40 }), ["near pickup", "near parcel", "far both"])
    assert.deepEqual(await findIds(articles, { radius: 40, delivery: "pickup" }), ["near pickup"])
    assert.deepEqual(await findIds(articles, { radius: 40, delivery: "shipping" }), ["near parcel", "far both"])
    assert.deepEqual(await findIds(articles), articles.map(({ id }) => id))
})

const listing = {
    title: "Canyon Grail",
    description: "<p>Size L</p>",
    status: "open",
    end_date: "2999-01-01T00:00:00Z",
    buy_now_price: "350",
    bid_price: "106",
    seller: { zip_code: "8200", city: "Schaffhausen" },
    images: [{ transformations: [{ url: "https://img.example/1/small" }, { url: "https://img.example/1/large" }] }],
}

function clientAnswering(get: () => Promise<object>) {
    return { listings: { get } } as unknown as RicardoClient
}

test("a listing becomes an offer", async () => {
    assert.deepEqual(await fetchRicardoOffer(clientAnswering(async () => listing), "1"), {
        site: "ricardo",
        title: "Canyon Grail",
        description: "<p>Size L</p>",
        price: "Enchère: CHF 106, achat immédiat: CHF 350",
        place: "8200 Schaffhausen",
        url: "https://www.ricardo.ch/fr/a/1",
        images: ["https://img.example/1/small"],
    })
})

test("the price says whether to buy or to bid", async () => {
    const priceOf = async (prices: object) =>
        (await fetchRicardoOffer(clientAnswering(async () => ({ ...listing, ...prices })), "1"))?.price
    assert.equal(await priceOf({ bid_price: undefined }), "Achat immédiat: CHF 350")
    assert.equal(await priceOf({ buy_now_price: undefined }), "Enchère: CHF 106")
})

test("an offline or ended listing is no offer", async () => {
    const answers = [
        async () => ({ ...listing, end_date: "2020-01-01T00:00:00Z" }),
        async () => ({ ...listing, status: "closed" }),
        async () => Promise.reject(new RicardoHttpError(404, "Not Found", "")),
    ]
    for (const answer of answers) assert.equal(await fetchRicardoOffer(clientAnswering(answer), "1"), null)

    const down = clientAnswering(async () => Promise.reject(new RicardoHttpError(500, "Down", "")))
    await assert.rejects(fetchRicardoOffer(down, "1"), /500/)
})
