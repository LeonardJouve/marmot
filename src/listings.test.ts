import assert from "node:assert/strict"
import { test } from "node:test"
import type { RicardoClient } from "@leonardjouve/ricardo-api"
import type { Listing, Locality, TuttiClient } from "@leonardjouve/tutti-api"
import type { Alert } from "./config.ts"
import {
    checkCategories,
    fetchCategories,
    fetchOffer,
    findCandidates,
    formatCategories,
} from "./listings.ts"

const alert: Alert = { name: "Bike", query: "gravel", wish: "a gravel bike" }
const home: Locality = { localityID: "geo-zipcode-1003", name: "1003" }

type Published = { id: string; ms: number }

/** Finds `near` when a location is set, `inCategory` when a category is, `all` otherwise. `read` collects the listings taken from the pages. */
function clientFinding({ all, near = [], read = [], inCategory = {} }: {
    all: Published[]
    near?: Published[]
    read?: string[]
    inCategory?: Record<string, Published[]>
}) {
    const search = () => {
        let found = all
        const builder = {
            price: () => builder,
            sort: () => builder,
            radius: () => builder,
            category: (id: string) => {
                found = inCategory[id] ?? []
                return builder
            },
            location: () => {
                found = near
                return builder
            },
            fetch: async () => ({
                async *paginate() {
                    for (const { id, ms } of found) {
                        read.push(id)
                        yield { listingID: id, timestamp: new Date(ms).toISOString() }
                    }
                },
            }),
        }
        return builder
    }
    return { search } as unknown as TuttiClient
}

function ricardoFinding(articles: { id: string; creation_date: string }[]) {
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

/** Pairs the client with other sites that have no listings. */
function onTutti(tutti: TuttiClient) {
    return { tutti, anibis: clientFinding({ all: [] }), ricardo: ricardoFinding([]) }
}

test("a radius searches nearby, and everywhere for shipped offers", async () => {
    const [near, far] = [{ id: "near", ms: 2 }, { id: "far", ms: 1 }]
    const client = clientFinding({ all: [near, far], near: [near] })
    const find = async (filters: Partial<Alert>) => {
        const candidates = await findCandidates(onTutti(client), home, new Map(), { ...alert, ...filters }, { fromMs: 0, untilMs: 10 })
        return candidates.map((candidate) => `${candidate.id} ${"isNear" in candidate && candidate.isNear}`)
    }

    assert.deepEqual(await find({ radius: 40 }), ["near true", "far false"])
    assert.deepEqual(await find({ radius: 40, delivery: "pickup" }), ["near true"])
    assert.deepEqual(await find({ radius: 40, delivery: "shipping" }), ["near true", "far true"])
    assert.deepEqual(await find({}), ["near true", "far true"])
})

test("a category narrows the search", async () => {
    const [bike, gravel] = [{ id: "bike", ms: 2 }, { id: "bag of gravel", ms: 1 }]
    const client = clientFinding({ all: [bike, gravel], inCategory: { bicycles: [bike] } })

    const candidates = await findCandidates(onTutti(client), home, new Map(), { ...alert, categories: { tutti: "bicycles" } }, { fromMs: 0, untilMs: 10 })
    assert.deepEqual(candidates.map(({ id }) => id), ["bike"])
})

const categories = [
    { categoryID: "books", label: "Bücher", children: [{ categoryID: "comics", label: "Comics", children: null }] },
    { categoryID: "sports", label: "Sport", children: null },
]

test("the category tree is indented", async () => {
    const client = { categories: { tree: async () => categories } } as unknown as TuttiClient
    const tree = formatCategories(await fetchCategories(client))
    assert.equal(tree, "books: Bücher\n  comics: Comics\nsports: Sport")
})

test("an unknown category is refused", () => {
    const known = [alert, { ...alert, categories: { tutti: "books" } }, { ...alert, categories: { anibis: "comics" } }]
    checkCategories(categories, known)
    for (const site of ["tutti", "anibis"]) {
        const mistaken = { ...alert, categories: { [site]: "comic" } }
        assert.throws(() => checkCategories(categories, [...known, mistaken]), new RegExp(`Bike: .* ${site} .* comic$`))
    }
})

test("a search keeps the period, and stops at the first older listing", async () => {
    const read: string[] = []
    const all = [20, 19, 10, 9, 8].map((ms) => ({ id: `at ${ms}`, ms }))

    const candidates = await findCandidates(onTutti(clientFinding({ all, read })), home, new Map(), alert, { fromMs: 10, untilMs: 20 })
    assert.deepEqual(candidates.map(({ id }) => id), ["at 19", "at 10"])
    assert.deepEqual(read, ["at 20", "at 19", "at 10", "at 9"])
})

test("a repeated listing is found once", async () => {
    const all = [{ id: "a", ms: 2 }, { id: "b", ms: 1 }, { id: "a", ms: 2 }]
    const candidates = await findCandidates(onTutti(clientFinding({ all })), home, new Map(), alert, { fromMs: 0, untilMs: 10 })
    assert.deepEqual(candidates.map(({ id }) => id), ["a", "b"])
})

test("all sites are searched, and a listing on both tutti and anibis is found once", async () => {
    const [onTutti, onBoth, onAnibis] = [{ id: "t", ms: 3 }, { id: "both", ms: 2 }, { id: "a", ms: 1 }]
    const clients = {
        tutti: clientFinding({ all: [onTutti, onBoth] }),
        anibis: clientFinding({ all: [onBoth, onAnibis] }),
        ricardo: ricardoFinding([{ id: "r", creation_date: new Date(1).toISOString() }]),
    }

    const candidates = await findCandidates(clients, home, new Map(), alert, { fromMs: 0, untilMs: 10 })
    assert.deepEqual(candidates.map(({ site, id }) => `${site} ${id}`), ["tutti t", "tutti both", "anibis a", "ricardo r"])
})

function clientAnswering(listing: Listing | null) {
    return { listings: { get: async () => listing } } as unknown as TuttiClient
}

test("a listing becomes an offer", async () => {
    const client = clientAnswering({
        listingID: "1",
        localization: { title: "Canyon Grail", body: "Size L" },
        formattedPrice: "1'000.-",
        postcodeInformation: { postcode: "1003", locationName: "Lausanne" },
        images: [{ rendition: { src: "https://img.example/1.jpg" } }],
    })

    const offer = {
        title: "Canyon Grail",
        description: "Size L",
        price: "1'000.-",
        place: "1003 Lausanne",
        images: ["https://img.example/1.jpg"],
    }
    const offline = clientAnswering(null)
    const ricardo = ricardoFinding([])
    assert.deepEqual(
        await fetchOffer({ tutti: client, anibis: offline, ricardo }, alert, { site: "tutti", id: "1", isNear: true }),
        { ...offer, site: "tutti", url: "https://www.tutti.ch/fr/vi/1" },
    )
    assert.deepEqual(
        await fetchOffer({ tutti: offline, anibis: client, ricardo }, alert, { site: "anibis", id: "1", isNear: true }),
        { ...offer, site: "anibis", url: "https://www.anibis.ch/fr/vi/1" },
    )
})

test("an offline listing is no offer", async () => {
    const clients = onTutti(clientAnswering(null))
    assert.equal(await fetchOffer(clients, alert, { site: "tutti", id: "1", isNear: true }), null)
})

test("only deliverable listings are offers", async () => {
    const cases: { delivery?: Alert["delivery"]; isNear: boolean; ships?: string; isOffer: boolean }[] = [
        { isNear: true, ships: "Non", isOffer: true },
        { isNear: false, ships: "Oui", isOffer: true },
        { isNear: false, ships: "Non", isOffer: false },
        { isNear: false, isOffer: false },
        { delivery: "shipping", isNear: true, ships: "Non", isOffer: false },
        { delivery: "shipping", isNear: true, isOffer: true },
    ]
    for (const { delivery, isNear, ships, isOffer } of cases) {
        const properties = ships ? [{ listingPropertyID: "bicycles_shippingAvailable", text: ships }] : []
        const client = clientAnswering({ listingID: "1", localization: { title: "Bike" }, properties })

        const offer = await fetchOffer(onTutti(client), { ...alert, delivery }, { site: "tutti", id: "1", isNear })
        assert.equal(offer !== null, isOffer, JSON.stringify({ delivery, isNear, ships }))
    }
})
